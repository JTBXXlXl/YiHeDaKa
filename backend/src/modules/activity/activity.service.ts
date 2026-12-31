import { isActivityExpired, isSubmissionWindowOpen } from './submission-window';
import { effectiveActivity, effectiveActivityStatusFilter } from './activity-expiry.policy';
import { endActivityIfDue } from './activity-expiry-transition';
import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ActivityJoinPolicy,
  ActivityMemberRole,
  ActivityMemberStatus,
  ActivityStatus,
  ActivityVisibility,
  GroupStatus,
  GroupMemberStatus,
  GroupRole,
  PlanStatus,
  ActivityType,
  Prisma,
  UploadCategory,
} from '@prisma/client';
import { withDeadlockRetry } from '../../common/db/with-deadlock-retry';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { isLiveMediaVisibleToOthers } from '../file/wechat-media-support.policy';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { GroupActivityAccessService } from '../group/group-activity-access.service';
import type {
  ActivityListQueryDto,
  CreateActivityDto,
  UpdateActivityDto,
  ReopenActivityDto,
} from './activity.dto';
import { captureActivityRuleVersion } from './activity-rule-version';
import { businessDateAt, endAtFromTargetDays, targetLastDate } from './target-checkin-window';
import { capturePlanRuleVersion } from '../plan/plan-rule-version';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import {
  ActivityRulePolicy,
  validTimezone,
  type NormalizedActivityRule,
  type NormalizedContentRule,
} from './activity-rule.policy';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '活动状态冲突', HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const PERSONAL_READING_KEY = 'personal-reading-v1';

function planLocalDate(instant: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (name: string) => parts.find((item) => item.type === name)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stable(item)]),
    );
  return value;
}

type ActivityWithRule = Prisma.ActivityGetPayload<{ include: { rule: true } }>;
type CreateActivityInput = CreateActivityDto & { timezone?: string };

@Injectable()
export class ActivityService {
  constructor(
    private readonly db: PrismaService,
    private readonly groupAccess: GroupActivityAccessService,
    private readonly policy: ActivityRulePolicy,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private reviewableMedia(file: { category: UploadCategory; sizeBytes: bigint }): boolean {
    return (
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live' ||
      ((file.category === UploadCategory.IMAGE || file.category === UploadCategory.AUDIO) &&
        file.sizeBytes <= 10n * 1024n * 1024n)
    );
  }

  private async visibleMediaIds(
    fileIds: Array<string | null>,
    viewerId: string,
  ): Promise<Set<string>> {
    const ids = [...new Set(fileIds.filter((id): id is string => Boolean(id)))];
    if (this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live')
      return new Set(ids);
    if (!ids.length) return new Set();
    const files = await this.db.file.findMany({
      where: { id: { in: ids }, deletedAt: null, status: { in: ['UPLOADED', 'BOUND'] } },
      select: {
        id: true,
        ownerId: true,
        category: true,
        auditStatus: true,
        objectKey: true,
        etag: true,
        wechatReview: { select: { state: true, objectKey: true, etag: true } },
      },
    });
    return new Set(
      files
        .filter((file) => file.ownerId === viewerId || isLiveMediaVisibleToOthers(file))
        .map((file) => file.id),
    );
  }

  private async event(
    tx: Prisma.TransactionClient,
    id: string,
    type: string,
    actorId: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.outbox.enqueue(
      {
        aggregateType: 'Activity',
        aggregateId: id,
        eventType: type,
        version: 1,
        requestId,
        payload: { actorId, activityId: id, ...payload },
      },
      tx,
    );
  }

  private async log(
    tx: Prisma.TransactionClient,
    id: string,
    actorId: string,
    action: string,
    requestId: string,
  ) {
    await this.audit.write(
      { actorId, action, targetType: 'Activity', targetId: id, requestId },
      tx,
    );
  }

  private title(value: string) {
    const title = value.trim();
    if ([...title].length < 2 || [...title].length > 100) throw invalid('活动标题长度无效');
    return title;
  }

  private description(value: string | undefined): string | null {
    if (value === undefined) return null;
    const text = value.trim();
    if ([...text].length > 2000) throw invalid('活动说明过长');
    return text || null;
  }

  private targetDays(value: number | null | undefined, required = false): number | null {
    if (value === undefined) {
      if (required) throw invalid('活动天数必填');
      return null;
    }
    if (value === null) throw invalid('活动天数不可清空');
    if (!Number.isInteger(value) || value < 1 || value > 366)
      throw invalid('目标打卡天数须为 1–366');
    return value;
  }

  private assertTargetWindow(
    startAt: Date,
    endAt: Date | null,
    timezone: string,
    days: number | null,
  ) {
    if (
      days !== null &&
      (!endAt || businessDateAt(endAt, timezone) <= targetLastDate(startAt, timezone, days))
    )
      throw invalid('打卡时间超出结束时间');
  }

  private windowFromDays(timezone: string, days: number, startAt = new Date()) {
    const endAt = endAtFromTargetDays(startAt, timezone, days);
    this.assertTargetWindow(startAt, endAt, timezone, days);
    return { startAt, endAt };
  }

  private ruleData(rule: NormalizedActivityRule) {
    return {
      frequencyType: rule.frequencyType,
      weekdays: rule.weekdays,
      customDates: rule.customDates,
      dailyStartTime: rule.dailyStartTime,
      dailyEndTime: rule.dailyEndTime,
      dailySubmissionLimit: rule.dailySubmissionLimit,
      contentRule: rule.contentRule as unknown as Prisma.InputJsonValue,
      allowViewOthers: rule.allowViewOthers,
    };
  }

  private storedRule(activity: ActivityWithRule): NormalizedActivityRule {
    if (!activity.rule) throw conflict();
    const rule = activity.rule;
    return {
      frequencyType: rule.frequencyType,
      weekdays: rule.weekdays,
      customDates: rule.customDates,
      dailyStartTime: rule.dailyStartTime,
      dailyEndTime: rule.dailyEndTime,
      dailySubmissionLimit: rule.dailySubmissionLimit,
      contentRule: rule.contentRule as unknown as NormalizedContentRule,
      allowViewOthers: rule.allowViewOthers,
    };
  }

  private full(activity: ActivityWithRule, canManage: boolean, canSubmit: boolean) {
    return {
      id: activity.id,
      ownerId: activity.ownerId,
      groupId: activity.groupId,
      openToMembers: activity.groupId ? activity.openToMembers : false,
      interactionEnabled: activity.interactionEnabled,
      planId: activity.planId,
      requiredInPlan: activity.planId ? false : null,
      targetCheckinDays: activity.targetCheckinDays,
      ruleVersion: activity.rule?.version ?? 1,
      ruleEffectiveAt: activity.rule?.effectiveAt,
      type: activity.type,
      title: activity.title,
      description: activity.description,
      coverFileId: activity.coverFileId,
      overviewMediaFileIds: activity.overviewMediaFileIds,
      timezone: activity.timezone,
      startAt: activity.startAt,
      endAt: activity.endAt,
      joinPolicy: activity.joinPolicy,
      visibility: activity.visibility,
      status: activity.status,
      expired: isActivityExpired(activity),
      publishedAt: activity.publishedAt,
      endedAt: activity.endedAt,
      archivedAt: activity.archivedAt,
      sourceTemplateId: activity.sourceTemplateId,
      sourceTemplateVersion: activity.sourceTemplateVersion,
      rules: this.storedRule(activity),
      capabilities: {
        canManage,
        canSubmit,
        canApplyMakeup: false,
        canInvite: canManage && activity.status === ActivityStatus.PUBLISHED,
        canViewProgress: canManage,
        canManageMakeup: false,
      },
    };
  }

  private summary(activity: ActivityWithRule) {
    return {
      id: activity.id,
      groupId: activity.groupId,
      openToMembers: activity.groupId ? activity.openToMembers : false,
      interactionEnabled: activity.interactionEnabled,
      planId: activity.planId,
      requiredInPlan: activity.planId ? false : null,
      targetCheckinDays: activity.targetCheckinDays,
      ruleVersion: activity.rule?.version ?? 1,
      ruleEffectiveAt: activity.rule?.effectiveAt,
      type: activity.type,
      title: activity.title,
      description: activity.description,
      coverFileId: activity.coverFileId,
      overviewMediaFileIds: activity.overviewMediaFileIds,
      timezone: activity.timezone,
      startAt: activity.startAt,
      endAt: activity.endAt,
      joinPolicy: activity.joinPolicy,
      visibility: activity.visibility,
      status: activity.status,
      expired: isActivityExpired(activity),
      rules: this.storedRule(activity),
      capabilities: {
        canManage: false,
        canSubmit: false,
        canInvite: false,
        canViewProgress: false,
        canManageMakeup: false,
      },
    };
  }

  private async bindProfileFile(
    tx: Prisma.TransactionClient,
    fileId: string,
    userId: string,
    activityId: string | null,
    cover: boolean,
  ) {
    await tx.$queryRaw`SELECT id FROM files WHERE id=${fileId}::uuid FOR UPDATE`;
    const file = await tx.file.findUnique({
      where: { id: fileId },
      include: { uploadSession: true },
    });
    if (
      !file ||
      file.ownerId !== userId ||
      (file.activityId && file.activityId !== activityId) ||
      (cover
        ? file.category !== UploadCategory.IMAGE
        : file.category !== UploadCategory.IMAGE &&
          file.category !== UploadCategory.VIDEO &&
          file.category !== UploadCategory.AUDIO) ||
      file.status !== 'UPLOADED' ||
      file.deletedAt !== null ||
      file.uploadSession.status !== 'UPLOADED' ||
      file.auditStatus === 'REJECTED' ||
      !this.reviewableMedia(file)
    )
      throw hidden();
    await tx.file.update({ where: { id: fileId }, data: { status: 'BOUND' } });
  }

  private async checkinUserCounts(ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.db.checkinSubmission.groupBy({
      by: ['activityId', 'userId'],
      where: { activityId: { in: ids }, status: 'VALID' },
    });
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.activityId, (counts.get(row.activityId) ?? 0) + 1);
    return counts;
  }

  private async targetProgress(userId: string, activity: ActivityWithRule) {
    const days = await this.db.checkinSubmission.groupBy({
      by: ['targetDate'],
      where: {
        activityId: activity.id,
        userId,
        status: 'VALID',
        submittedAt: { gte: activity.startAt },
        targetDate: {
          gte: new Date(`${businessDateAt(activity.startAt, activity.timezone)}T00:00:00Z`),
          ...(activity.endAt
            ? {
                lte: new Date(
                  `${businessDateAt(new Date(activity.endAt.getTime() - 1), activity.timezone)}T00:00:00Z`,
                ),
              }
            : {}),
        },
      },
    });
    return days.length;
  }

  private async bindOverviewMedia(
    tx: Prisma.TransactionClient,
    ids: string[],
    userId: string,
    activityId: string,
    existingIds: string[] = [],
  ) {
    if (ids.length > 11 || new Set(ids).size !== ids.length) throw invalid('概述媒体数量无效');
    if (ids.length)
      await tx.$queryRaw`SELECT id FROM files WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
    const files = await tx.file.findMany({
      where: { id: { in: ids } },
      include: { uploadSession: true },
    });
    if (
      files.length !== ids.length ||
      files.some(
        (file) =>
          file.ownerId !== userId ||
          (file.activityId && file.activityId !== activityId) ||
          file.deletedAt !== null ||
          (file.status !== 'UPLOADED' &&
            !(existingIds.includes(file.id) && file.status === 'BOUND')) ||
          file.uploadSession.status !== 'UPLOADED' ||
          file.auditStatus === 'REJECTED' ||
          !this.reviewableMedia(file),
      )
    )
      throw hidden();
    const count = (category: UploadCategory) =>
      files.filter((file) => file.category === category).length;
    if (
      count(UploadCategory.IMAGE) > 9 ||
      count(UploadCategory.VIDEO) > 1 ||
      count(UploadCategory.AUDIO) > 1 ||
      files.some(
        (file) =>
          file.category !== UploadCategory.IMAGE &&
          file.category !== UploadCategory.VIDEO &&
          file.category !== UploadCategory.AUDIO,
      )
    )
      throw invalid('概述媒体类型或数量无效');
    await tx.file.updateMany({
      where: { id: { in: ids.filter((id) => !existingIds.includes(id)) } },
      data: { status: 'BOUND' },
    });
  }

  async assertCanCreate(userId: string, body: CreateActivityInput): Promise<void> {
    if (body.type !== ActivityType.CHECKIN) throw invalid('签到活动已关闭');
    if (body.groupId && !body.planId) throw invalid('圈内独立任务已关闭，请关联计划');
    if (body.groupId) await this.groupAccess.restoreExpired(body.groupId, userId);
    if (body.groupId) {
      const group = await this.db.group.findUnique({
        where: { id: body.groupId },
        select: { status: true },
      });
      const member = await this.db.groupMember.findUnique({
        where: { groupId_userId: { groupId: body.groupId, userId } },
        select: { status: true, role: true },
      });
      if (group?.status !== GroupStatus.ACTIVE || member?.status !== GroupMemberStatus.ACTIVE)
        throw hidden();
      if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
    }
    if (body.planId) {
      const plan = await this.db.plan.findUnique({
        where: { id: body.planId },
        select: { groupId: true, status: true, creatorId: true },
      });
      if (
        !plan ||
        !body.groupId ||
        plan.groupId !== body.groupId ||
        body.type !== ActivityType.CHECKIN
      )
        throw invalid('只能关联本圈打卡计划');
      if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED)
        throw conflict();
      const member = await this.db.groupMember.findUnique({
        where: { groupId_userId: { groupId: body.groupId, userId } },
        select: { role: true },
      });
      if (member?.role !== GroupRole.OWNER && plan.creatorId !== userId) throw forbidden();
    }
  }

  async create(
    userId: string,
    body: CreateActivityInput,
    requestId: string,
    key: string | undefined,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key) || key === PERSONAL_READING_KEY)
      throw invalid('Idempotency-Key 无效');
    await this.assertCanCreate(userId, body);
    const draft = retryDraft
      ? undefined
      : {
          kind: 'ACTIVITY_EDIT' as const,
          requestKey: createHash('sha256').update(`ACTIVITY_CREATE:${key}`).digest('hex'),
          snapshot: { ...body, creationKey: key },
        };
    try {
      await this.safety.assertTextAllowed(userId, 3, body.title, draft);
      if (body.description) await this.safety.assertTextAllowed(userId, 3, body.description, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    const result = await this.db.$transaction(async (tx) => {
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='ACTIVITY_EDIT' AND target_id IS NULL
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      return this.createInTransaction(tx, userId, body, requestId, key);
    });
    return this.get(userId, result.id);
  }

  async createInTransaction(
    tx: Prisma.TransactionClient,
    userId: string,
    body: CreateActivityInput,
    requestId: string,
    key: string | undefined,
    source?: { templateId: string; version: number; requestHash: string },
  ): Promise<{ id: string; created: boolean }> {
    if (body.type !== ActivityType.CHECKIN) throw invalid('签到活动已关闭');
    if (body.groupId && !body.planId) throw invalid('圈内独立任务已关闭，请关联计划');
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw invalid('Idempotency-Key 无效');
    if (key === PERSONAL_READING_KEY) throw invalid('Idempotency-Key 不可用');
    const creationHash = createHash('sha256')
      .update(JSON.stringify(stable(body)))
      .digest('hex');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${key}))::text`;
    const existing = await tx.activity.findUnique({
      where: { ownerId_creationKey: { ownerId: userId, creationKey: key } },
    });
    if (existing) {
      if (existing.creationHash !== creationHash) throw conflict();
      if ((existing.sourceTemplateId ?? null) !== (source?.templateId ?? null)) throw conflict();
      return { id: existing.id, created: false };
    }
    if (body.groupId) await this.groupAccess.assertCanCreate(tx, body.groupId, userId);
    if (body.planId) {
      await tx.$queryRaw`SELECT id FROM plans WHERE id = ${body.planId}::uuid FOR UPDATE`;
      const plan = await tx.plan.findUnique({ where: { id: body.planId } });
      if (
        !plan ||
        !body.groupId ||
        plan.groupId !== body.groupId ||
        body.type !== ActivityType.CHECKIN
      )
        throw invalid('只能关联本圈打卡计划');
      if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED)
        throw conflict();
      const member = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: body.groupId, userId } },
      });
      if (member?.role !== GroupRole.OWNER && plan.creatorId !== userId) throw forbidden();
    }
    const timezone = validTimezone(body.timezone ?? 'Asia/Shanghai');
    const targetCheckinDays = this.targetDays(body.targetCheckinDays, true)!;
    const { startAt, endAt } = this.windowFromDays(timezone, targetCheckinDays);
    if (body.planId) {
      const plan = await tx.plan.findUniqueOrThrow({ where: { id: body.planId } });
      if (
        planLocalDate(endAt, plan.timezone) < plan.startDate.toISOString().slice(0, 10) ||
        (plan.endDate &&
          planLocalDate(startAt, plan.timezone) > plan.endDate.toISOString().slice(0, 10))
      )
        throw invalid('任务时间与计划时间没有重叠');
    }
    const rule = this.policy.normalize(body.type, body.rules, timezone, startAt, endAt);
    const activity = await tx.activity.create({
      data: {
        ownerId: userId,
        groupId: body.groupId ?? null,
        openToMembers: body.groupId ? (body.openToMembers ?? true) : false,
        interactionEnabled: body.interactionEnabled ?? true,
        planId: body.planId ?? null,
        requiredInPlan: body.planId ? false : null,
        targetCheckinDays,
        creationKey: key,
        creationHash,
        type: body.type,
        title: this.title(body.title),
        description: this.description(body.description),
        coverFileId: body.coverFileId ?? null,
        overviewMediaFileIds: body.overviewMediaFileIds ?? [],
        timezone,
        startAt,
        endAt,
        visibility: body.visibility ?? ActivityVisibility.PRIVATE,
        joinPolicy: body.joinPolicy ?? ActivityJoinPolicy.APPROVAL,
        sourceTemplateId: source?.templateId ?? null,
        sourceTemplateVersion: source?.version ?? null,
        sourceTemplateRequestHash: source?.requestHash ?? null,
      },
    });
    if (body.planId) {
      const effectiveAt = new Date();
      await tx.planTaskChange.create({
        data: {
          activityId: activity.id,
          fromPlanId: null,
          toPlanId: body.planId,
          fromRequired: null,
          toRequired: false,
          actorId: userId,
          requestId,
          effectiveAt,
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'PLAN_TASK_BOUND',
          targetType: 'Plan',
          targetId: body.planId,
          requestId,
          metadata: { activityId: activity.id, requiredInPlan: false },
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'Plan',
          aggregateId: body.planId,
          eventType: 'Plan.TaskBound',
          version: 1,
          requestId,
          payload: {
            actorId: userId,
            planId: body.planId,
            activityId: activity.id,
            requiredInPlan: false,
          },
        },
        tx,
      );
      await capturePlanRuleVersion(tx, body.planId, effectiveAt);
    }
    if (body.coverFileId)
      await this.bindProfileFile(tx, body.coverFileId, userId, activity.id, true);
    if (body.overviewMediaFileIds?.length)
      await this.bindOverviewMedia(tx, body.overviewMediaFileIds, userId, activity.id);
    await tx.activityRule.create({ data: { activityId: activity.id, ...this.ruleData(rule) } });
    await captureActivityRuleVersion(tx, activity.id, false);
    await tx.activityMember.create({
      data: {
        activityId: activity.id,
        userId,
        role: ActivityMemberRole.OWNER,
        status: ActivityMemberStatus.ACTIVE,
        joinedAt: new Date(),
      },
    });
    await this.log(tx, activity.id, userId, 'ACTIVITY_DRAFT_CREATE', requestId);
    await this.event(tx, activity.id, 'Activity.DraftCreated', userId, requestId, {
      status: ActivityStatus.DRAFT,
      ruleVersion: 1,
    });
    return { id: activity.id, created: true };
  }

  async get(userId: string, id: string) {
    const stored = await this.db.activity.findUnique({ where: { id }, include: { rule: true } });
    if (
      !stored ||
      stored.type !== ActivityType.CHECKIN ||
      (stored.groupId && !stored.planId) ||
      stored.creationKey === PERSONAL_READING_KEY
    )
      throw hidden();
    const activity = effectiveActivity(stored, new Date());
    const member = await this.db.activityMember.findUnique({
      where: { activityId_userId: { activityId: id, userId } },
    });
    const activityMember = member?.status === ActivityMemberStatus.ACTIVE;
    const groupReadable = activity.groupId
      ? await this.groupAccess.canRead(activity.groupId, userId)
      : false;
    const group = activity.groupId
      ? await this.db.group.findUnique({
          where: { id: activity.groupId },
          select: { status: true },
        })
      : null;
    const canReadFull =
      (activityMember || Boolean(activity.groupId && activity.openToMembers && groupReadable)) &&
      (!activity.groupId || groupReadable || group?.status === GroupStatus.DISSOLVED);
    if (activity.status === ActivityStatus.DRAFT && (!canReadFull || activity.ownerId !== userId))
      throw hidden();
    if (canReadFull) {
      const visibleMedia = await this.visibleMediaIds(
        [activity.coverFileId, ...activity.overviewMediaFileIds],
        userId,
      );
      const canManage =
        activity.ownerId === userId &&
        (!activity.groupId || groupReadable) &&
        activity.status !== ActivityStatus.ARCHIVED;
      const now = new Date();
      const canSubmit =
        activity.status === ActivityStatus.PUBLISHED &&
        (activity.groupId ? group?.status === GroupStatus.ACTIVE && groupReadable : true) &&
        (activityMember || Boolean(activity.groupId && activity.openToMembers && groupReadable)) &&
        isSubmissionWindowOpen(activity, now);
      return {
        ...this.full(activity, canManage, canSubmit),
        coverFileId:
          activity.coverFileId && visibleMedia.has(activity.coverFileId)
            ? activity.coverFileId
            : null,
        overviewMediaFileIds: activity.overviewMediaFileIds.filter((fileId) =>
          visibleMedia.has(fileId),
        ),
        checkinUserCount: (await this.checkinUserCounts([id])).get(id) ?? 0,
        targetCheckinCompletedDays: activity.targetCheckinDays
          ? await this.targetProgress(userId, activity)
          : undefined,
      };
    }
    if (
      activity.status === ActivityStatus.PUBLISHED &&
      (groupReadable ||
        (!activity.groupId && activity.visibility === ActivityVisibility.DISCOVERABLE))
    ) {
      const visibleMedia = await this.visibleMediaIds(
        [activity.coverFileId, ...activity.overviewMediaFileIds],
        userId,
      );
      return {
        ...this.summary(activity),
        capabilities: {
          ...this.summary(activity).capabilities,
          canSubmit: Boolean(
            activity.groupId &&
              activity.openToMembers &&
              groupReadable &&
              isSubmissionWindowOpen(activity),
          ),
        },
        coverFileId:
          activity.groupId && activity.coverFileId && visibleMedia.has(activity.coverFileId)
            ? activity.coverFileId
            : null,
        overviewMediaFileIds: activity.groupId
          ? activity.overviewMediaFileIds.filter((fileId) => visibleMedia.has(fileId))
          : [],
        targetCheckinDays: activity.groupId ? activity.targetCheckinDays : null,
        targetCheckinCompletedDays:
          activity.groupId && activity.targetCheckinDays
            ? await this.targetProgress(userId, activity)
            : undefined,
        checkinUserCount: activity.groupId
          ? ((await this.checkinUserCounts([id])).get(id) ?? 0)
          : undefined,
      };
    }
    throw hidden();
  }

  async list(userId: string, page: ActivityListQueryDto) {
    await this.groupAccess.restoreExpiredForUser(userId);
    if (page.groupId && !(await this.groupAccess.canRead(page.groupId, userId))) throw hidden();
    const activeMember = { some: { userId, status: ActivityMemberStatus.ACTIVE } };
    const activeGroupMember = { some: { userId, status: 'ACTIVE' as const } };
    const now = new Date();
    const where: Prisma.ActivityWhereInput = {
      AND: [
        { OR: [{ creationKey: null }, { creationKey: { not: 'personal-reading-v1' } }] },
        effectiveActivityStatusFilter(page.status, now),
        { type: ActivityType.CHECKIN },
        { OR: [{ groupId: null }, { planId: { not: null } }] },
      ],
      ...(page.groupId ? { groupId: page.groupId } : {}),
      OR: [
        { groupId: null, members: activeMember },
        {
          group: { is: { status: GroupStatus.ACTIVE, members: activeGroupMember } },
          status: { in: [ActivityStatus.PUBLISHED, ActivityStatus.ENDED, ActivityStatus.ARCHIVED] },
        },
        {
          group: { is: { status: GroupStatus.ACTIVE, members: activeGroupMember } },
          ownerId: userId,
        },
        { group: { is: { status: GroupStatus.DISSOLVED } }, members: activeMember },
      ],
    };
    const [total, rows] = await this.db.$transaction([
      this.db.activity.count({ where }),
      this.db.activity.findMany({
        where,
        include: {
          rule: true,
          group: {
            select: {
              status: true,
              members: { where: { userId }, select: { status: true, role: true } },
            },
          },
          members: { where: { userId }, select: { status: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const checkinCounts = await this.checkinUserCounts(rows.map((row) => row.id));
    const visibleMedia = await this.visibleMediaIds(
      rows.flatMap((row) => [row.coverFileId, ...row.overviewMediaFileIds]),
      userId,
    );
    const items = rows.map((stored) => {
      const activity = effectiveActivity(stored, now);
      const isMember = activity.members.some((item) => item.status === ActivityMemberStatus.ACTIVE);
      const manage =
        isMember &&
        activity.ownerId === userId &&
        (!activity.groupId || activity.group?.status === GroupStatus.ACTIVE) &&
        activity.status !== ActivityStatus.ARCHIVED;
      const gm = activity.group?.members[0];
      return {
        id: activity.id,
        type: activity.type,
        title: activity.title,
        coverFileId:
          activity.coverFileId && visibleMedia.has(activity.coverFileId)
            ? activity.coverFileId
            : null,
        overviewMediaFileIds: activity.overviewMediaFileIds.filter((fileId) =>
          visibleMedia.has(fileId),
        ),
        checkinUserCount: checkinCounts.get(activity.id) ?? 0,
        groupId: activity.groupId,
        openToMembers: activity.groupId ? activity.openToMembers : false,
        interactionEnabled: activity.interactionEnabled,
        planId: activity.planId,
        requiredInPlan: activity.planId ? false : null,
        targetCheckinDays: activity.targetCheckinDays,
        ruleVersion: activity.rule?.version ?? 1,
        ruleEffectiveAt: activity.rule?.effectiveAt,
        status: activity.status,
        expired: isActivityExpired(activity),
        startAt: activity.startAt,
        endAt: activity.endAt,
        capabilities: {
          canManage: manage,
          canSubmit:
            (activity.groupId
              ? activity.group?.status === GroupStatus.ACTIVE &&
                gm?.status === GroupMemberStatus.ACTIVE
              : true) &&
            (isMember ||
              Boolean(
                activity.groupId &&
                  activity.openToMembers &&
                  activity.group?.status === GroupStatus.ACTIVE &&
                  gm?.status === GroupMemberStatus.ACTIVE,
              )) &&
            activity.status === ActivityStatus.PUBLISHED &&
            isSubmissionWindowOpen(activity, now),
          canInvite: manage && activity.status === ActivityStatus.PUBLISHED,
          canViewProgress: manage,
          canManageMakeup: false,
        },
      };
    });
    return { items, page: page.page, pageSize: page.pageSize, total };
  }

  private async lockActivity(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${id}::uuid FOR UPDATE`;
    const activity = await tx.activity.findUnique({ where: { id }, include: { rule: true } });
    if (
      !activity ||
      activity.type !== ActivityType.CHECKIN ||
      (activity.groupId && !activity.planId) ||
      activity.creationKey === PERSONAL_READING_KEY
    )
      throw hidden();
    return activity;
  }

  private async beforeManage(userId: string, id: string) {
    const activity = await this.db.activity.findUnique({
      where: { id },
      select: { ownerId: true, groupId: true, planId: true, creationKey: true },
    });
    if (!activity || (activity.groupId && !activity.planId)) throw hidden();
    if (activity.creationKey === PERSONAL_READING_KEY) throw hidden();
    if (activity.ownerId !== userId) {
      if (activity.groupId && (await this.groupAccess.canRead(activity.groupId, userId)))
        throw forbidden();
      throw hidden();
    }
    if (activity.groupId) await this.groupAccess.restoreExpired(activity.groupId, userId);
    return activity;
  }

  private async assertOwner(
    tx: Prisma.TransactionClient,
    activity: ActivityWithRule,
    userId: string,
  ) {
    if (activity.ownerId !== userId) throw forbidden();
    const member = await tx.activityMember.findUnique({
      where: { activityId_userId: { activityId: activity.id, userId } },
    });
    if (member?.status !== ActivityMemberStatus.ACTIVE) throw hidden();
  }

  async assertCanEdit(userId: string, id: string) {
    const before = await this.beforeManage(userId, id);
    const stored = await this.db.activity.findUnique({
      where: { id },
      select: { status: true, endAt: true },
    });
    if (!stored) throw hidden();
    const current = effectiveActivity(stored, new Date());
    if (current.status !== ActivityStatus.DRAFT && current.status !== ActivityStatus.PUBLISHED)
      throw conflict();
    if (before.groupId && !(await this.groupAccess.canRead(before.groupId, userId))) throw hidden();
    return before;
  }

  async update(
    userId: string,
    id: string,
    body: UpdateActivityDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    const before = await this.assertCanEdit(userId, id);
    const draft = retryDraft
      ? undefined
      : { kind: 'ACTIVITY_EDIT' as const, targetId: id, snapshot: body };
    try {
      if (body.title) await this.safety.assertTextAllowed(userId, 3, body.title, draft);
      if (body.description) await this.safety.assertTextAllowed(userId, 3, body.description, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    const result = await withDeadlockRetry(() =>
      this.db.$transaction(async (tx) => {
        if (before.groupId) await this.groupAccess.assertCanManage(tx, before.groupId, userId);
        if (before.planId)
          await tx.$queryRaw`SELECT id FROM plans WHERE id = ${before.planId}::uuid FOR UPDATE`;
        const activity = effectiveActivity(await this.lockActivity(tx, id), new Date());
        await this.assertOwner(tx, activity, userId);
        if (
          activity.status !== ActivityStatus.DRAFT &&
          activity.status !== ActivityStatus.PUBLISHED
        )
          throw conflict();
        const coreTouched = ['timezone', 'visibility', 'joinPolicy', 'rules'].some((field) =>
          Object.prototype.hasOwnProperty.call(body, field),
        );
        if (activity.status === ActivityStatus.PUBLISHED && coreTouched) throw conflict();
        if (retryDraft) {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
              AND user_id=${userId}::uuid AND kind='ACTIVITY_EDIT' AND target_id=${id}::uuid
              AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1) throw conflict();
        }
        const timezone = body.timezone ? validTimezone(body.timezone) : activity.timezone;
        const targetCheckinDays =
          body.targetCheckinDays === undefined
            ? activity.targetCheckinDays
            : this.targetDays(body.targetCheckinDays);
        const startAt = activity.startAt;
        const windowDirty =
          body.targetCheckinDays !== undefined ||
          (body.timezone !== undefined && timezone !== activity.timezone);
        const endAt =
          targetCheckinDays === null
            ? activity.endAt
            : windowDirty || !activity.endAt
              ? endAtFromTargetDays(startAt, timezone, targetCheckinDays)
              : activity.endAt;
        if (activity.planId && endAt) {
          const plan = await tx.plan.findUniqueOrThrow({ where: { id: activity.planId } });
          if (
            planLocalDate(endAt, plan.timezone) < plan.startDate.toISOString().slice(0, 10) ||
            (plan.endDate &&
              planLocalDate(startAt, plan.timezone) > plan.endDate.toISOString().slice(0, 10))
          )
            throw invalid('任务时间与计划时间没有重叠');
        }
        const rule =
          activity.status === ActivityStatus.DRAFT
            ? this.policy.normalize(
                activity.type,
                body.rules,
                timezone,
                startAt,
                endAt,
                this.storedRule(activity),
              )
            : this.storedRule(activity);
        const desired = {
          title: body.title === undefined ? activity.title : this.title(body.title),
          description:
            body.description === undefined
              ? activity.description
              : this.description(body.description),
          coverFileId: body.coverFileId === undefined ? activity.coverFileId : body.coverFileId,
          overviewMediaFileIds:
            body.overviewMediaFileIds === undefined
              ? activity.overviewMediaFileIds
              : body.overviewMediaFileIds,
          targetCheckinDays,
          timezone,
          startAt,
          endAt,
          visibility: body.visibility ?? activity.visibility,
          joinPolicy: body.joinPolicy ?? activity.joinPolicy,
          openToMembers: activity.groupId ? (body.openToMembers ?? activity.openToMembers) : false,
          interactionEnabled: body.interactionEnabled ?? activity.interactionEnabled,
        };
        this.assertTargetWindow(
          desired.startAt,
          desired.endAt,
          desired.timezone,
          desired.targetCheckinDays,
        );
        const ruleChanged = JSON.stringify(rule) !== JSON.stringify(this.storedRule(activity));
        const targetChanged = desired.targetCheckinDays !== activity.targetCheckinDays;
        const activityChanged =
          desired.title !== activity.title ||
          desired.description !== activity.description ||
          targetChanged ||
          desired.coverFileId !== activity.coverFileId ||
          JSON.stringify(desired.overviewMediaFileIds) !==
            JSON.stringify(activity.overviewMediaFileIds) ||
          desired.timezone !== activity.timezone ||
          desired.startAt.getTime() !== activity.startAt.getTime() ||
          desired.endAt?.getTime() !== activity.endAt?.getTime() ||
          desired.visibility !== activity.visibility ||
          desired.joinPolicy !== activity.joinPolicy ||
          desired.openToMembers !== activity.openToMembers ||
          desired.interactionEnabled !== activity.interactionEnabled;
        if (!ruleChanged && !activityChanged) return false;
        if (desired.coverFileId && desired.coverFileId !== activity.coverFileId)
          await this.bindProfileFile(tx, desired.coverFileId, userId, id, true);
        if (body.overviewMediaFileIds)
          await this.bindOverviewMedia(
            tx,
            body.overviewMediaFileIds,
            userId,
            id,
            activity.overviewMediaFileIds,
          );
        await tx.activity.update({ where: { id }, data: desired });
        if (desired.interactionEnabled !== activity.interactionEnabled)
          await this.audit.write(
            {
              actorId: userId,
              action: 'ACTIVITY_INTERACTION_CHANGED',
              targetType: 'Activity',
              targetId: id,
              requestId,
              metadata: {
                oldValue: activity.interactionEnabled,
                newValue: desired.interactionEnabled,
              },
            },
            tx,
          );
        if (desired.openToMembers !== activity.openToMembers)
          await this.audit.write(
            {
              actorId: userId,
              action: 'ACTIVITY_PARTICIPATION_CHANGED',
              targetType: 'Activity',
              targetId: id,
              requestId,
              metadata: { oldValue: activity.openToMembers, newValue: desired.openToMembers },
            },
            tx,
          );
        const removedProfileFiles = [
          ...(activity.coverFileId && activity.coverFileId !== desired.coverFileId
            ? [activity.coverFileId]
            : []),
          ...activity.overviewMediaFileIds.filter(
            (fileId) => !desired.overviewMediaFileIds.includes(fileId),
          ),
        ];
        if (removedProfileFiles.length)
          await tx.file.updateMany({
            where: { id: { in: removedProfileFiles }, status: 'BOUND' },
            data: { status: 'UPLOADED' },
          });
        if (ruleChanged)
          await tx.activityRule.update({ where: { activityId: id }, data: this.ruleData(rule) });
        let ruleVersion = activity.rule?.version ?? 1;
        if (
          ruleChanged ||
          targetChanged ||
          desired.timezone !== activity.timezone ||
          desired.startAt.getTime() !== activity.startAt.getTime() ||
          desired.endAt?.getTime() !== activity.endAt?.getTime()
        ) {
          ruleVersion = (
            await captureActivityRuleVersion(tx, id, activity.status === ActivityStatus.PUBLISHED)
          ).version;
        }
        await this.log(
          tx,
          id,
          userId,
          activity.status === ActivityStatus.DRAFT ? 'ACTIVITY_DRAFT_UPDATE' : 'ACTIVITY_UPDATE',
          requestId,
        );
        await this.event(
          tx,
          id,
          activity.status === ActivityStatus.DRAFT ? 'Activity.DraftUpdated' : 'Activity.Updated',
          userId,
          requestId,
          { status: activity.status, ruleVersion },
        );
        return true;
      }),
    );
    void result;
    return this.get(userId, id);
  }

  async publish(userId: string, id: string, requestId: string) {
    const before = await this.beforeManage(userId, id);
    await this.db.$transaction(async (tx) => {
      if (before.groupId) await this.groupAccess.assertCanManage(tx, before.groupId, userId);
      const activity = effectiveActivity(await this.lockActivity(tx, id), new Date());
      await this.assertOwner(tx, activity, userId);
      if (activity.status === ActivityStatus.PUBLISHED) return;
      if (activity.status !== ActivityStatus.DRAFT) throw conflict();
      if (activity.endAt && activity.endAt <= new Date()) throw conflict();
      this.policy.normalize(
        activity.type,
        undefined,
        activity.timezone,
        activity.startAt,
        activity.endAt,
        this.storedRule(activity),
      );
      await tx.activity.update({
        where: { id },
        data: { status: ActivityStatus.PUBLISHED, publishedAt: new Date() },
      });
      await this.log(tx, id, userId, 'ACTIVITY_PUBLISH', requestId);
      await this.event(tx, id, 'Activity.Published', userId, requestId, {
        status: ActivityStatus.PUBLISHED,
        openToMembers: Boolean(activity.groupId && activity.openToMembers),
        ruleVersion: activity.rule?.version ?? 1,
      });
    });
    return this.get(userId, id);
  }

  async end(userId: string, id: string, requestId: string) {
    const before = await this.beforeManage(userId, id);
    await this.db.$transaction(async (tx) => {
      if (before.groupId) await this.groupAccess.assertCanManage(tx, before.groupId, userId);
      const activity = await this.lockActivity(tx, id);
      await this.assertOwner(tx, activity, userId);
      if (await endActivityIfDue(tx, activity, new Date(), this.audit, this.outbox)) return;
      if (activity.status === ActivityStatus.ENDED) return;
      if (activity.status !== ActivityStatus.PUBLISHED) throw conflict();
      await tx.activity.update({
        where: { id },
        data: { status: ActivityStatus.ENDED, endedAt: new Date() },
      });
      await this.log(tx, id, userId, 'ACTIVITY_END', requestId);
      await this.event(tx, id, 'Activity.Ended', userId, requestId, {
        status: ActivityStatus.ENDED,
        reason: 'OWNER_ENDED',
      });
    });
    return this.get(userId, id);
  }

  async archive(userId: string, id: string, requestId: string) {
    const before = await this.beforeManage(userId, id);
    await this.db.$transaction(async (tx) => {
      if (before.groupId) await this.groupAccess.assertCanManage(tx, before.groupId, userId);
      const stored = await this.lockActivity(tx, id);
      await this.assertOwner(tx, stored, userId);
      const now = new Date();
      const activity = effectiveActivity(stored, now);
      if (activity.status === ActivityStatus.ARCHIVED) return;
      if (activity.status !== ActivityStatus.ENDED) throw conflict();
      await endActivityIfDue(tx, stored, now, this.audit, this.outbox);
      await tx.activity.update({
        where: { id },
        data: { status: ActivityStatus.ARCHIVED, archivedAt: new Date() },
      });
      await this.log(tx, id, userId, 'ACTIVITY_ARCHIVE', requestId);
      await this.event(tx, id, 'Activity.Archived', userId, requestId, {
        status: ActivityStatus.ARCHIVED,
      });
    });
    return this.get(userId, id);
  }

  async reopen(userId: string, id: string, body: ReopenActivityDto, requestId: string) {
    const days = this.targetDays(body.targetCheckinDays, true)!;
    if (!Number.isInteger(body.expectedRuleVersion) || body.expectedRuleVersion < 1)
      throw invalid('规则版本无效');
    const before = await this.beforeManage(userId, id);
    await withDeadlockRetry(() =>
      this.db.$transaction(async (tx) => {
        if (before.groupId) await this.groupAccess.assertCanManage(tx, before.groupId, userId);
        if (before.planId)
          await tx.$queryRaw`SELECT id FROM plans WHERE id = ${before.planId}::uuid FOR UPDATE`;
        const stored = await this.lockActivity(tx, id);
        await this.assertOwner(tx, stored, userId);
        const now = new Date();
        const activity = effectiveActivity(stored, now);
        if (
          activity.status !== ActivityStatus.ENDED ||
          activity.rule?.version !== body.expectedRuleVersion
        )
          throw conflict();
        const window = this.windowFromDays(activity.timezone, days, now);
        if (activity.planId) {
          const plan = await tx.plan.findUniqueOrThrow({ where: { id: activity.planId } });
          if (
            (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED) ||
            planLocalDate(window.endAt, plan.timezone) <
              plan.startDate.toISOString().slice(0, 10) ||
            (plan.endDate &&
              planLocalDate(now, plan.timezone) > plan.endDate.toISOString().slice(0, 10))
          )
            throw conflict();
        }
        await endActivityIfDue(tx, stored, now, this.audit, this.outbox);
        await tx.activity.update({
          where: { id },
          data: {
            ...window,
            targetCheckinDays: days,
            status: ActivityStatus.PUBLISHED,
            publishedAt: now,
            endedAt: null,
          },
        });
        const rule = await captureActivityRuleVersion(tx, id, true, now);
        // A new round starts now, rather than the next business day used for ordinary rule edits.
        const effectiveDay = businessDateAt(now, activity.timezone);
        await tx.$executeRaw`UPDATE activity_rule_versions SET effective_business_date=${effectiveDay}::date
        WHERE activity_id=${id}::uuid AND version=${rule.version}`;
        await this.log(tx, id, userId, 'ACTIVITY_REOPEN', requestId);
        await this.event(tx, id, 'Activity.Published', userId, requestId, {
          status: ActivityStatus.PUBLISHED,
          reason: 'REOPENED',
          ruleVersion: rule.version,
        });
      }),
    );
    return this.get(userId, id);
  }

  async joinViaInvite(tx: Prisma.TransactionClient, userId: string, id: string, requestId: string) {
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${id}::uuid FOR UPDATE`;
    const activity = await tx.activity.findUnique({ where: { id } });
    if (
      !activity ||
      activity.type !== ActivityType.CHECKIN ||
      (Boolean(activity.groupId) && !activity.planId) ||
      activity.creationKey === PERSONAL_READING_KEY ||
      activity.status !== ActivityStatus.PUBLISHED ||
      (activity.endAt && activity.endAt <= new Date())
    )
      throw hidden();
    if (activity.groupId) {
      const group = await tx.group.findUnique({ where: { id: activity.groupId } });
      const groupMember = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: activity.groupId, userId } },
      });
      if (group?.status !== GroupStatus.ACTIVE || groupMember?.status !== GroupMemberStatus.ACTIVE)
        throw forbidden();
    }
    const member = await tx.activityMember.findUnique({
      where: { activityId_userId: { activityId: id, userId } },
    });
    if (member?.status === ActivityMemberStatus.ACTIVE)
      return { status: 'ACTIVE' as const, targetId: id, changed: false };
    if (activity.joinPolicy === ActivityJoinPolicy.APPROVAL)
      return { status: 'PENDING' as const, targetId: id, changed: true };
    await tx.activityMember.upsert({
      where: { activityId_userId: { activityId: id, userId } },
      create: {
        activityId: id,
        userId,
        role: ActivityMemberRole.PARTICIPANT,
        status: ActivityMemberStatus.ACTIVE,
        joinedAt: new Date(),
      },
      update: {
        role: ActivityMemberRole.PARTICIPANT,
        status: ActivityMemberStatus.ACTIVE,
        leftAt: null,
        joinedAt: new Date(),
      },
    });
    await this.log(tx, id, userId, 'ACTIVITY_JOIN_INVITE', requestId);
    await this.event(tx, id, 'Activity.MemberJoined', userId, requestId, {
      userId,
      source: 'INVITE',
    });
    return { status: 'ACTIVE' as const, targetId: id, changed: true };
  }

  async approveInviteClaim(
    tx: Prisma.TransactionClient,
    actorId: string,
    activityId: string,
    userId: string,
    requestId: string,
  ) {
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
    const activity = await tx.activity.findUnique({ where: { id: activityId } });
    if (
      !activity ||
      activity.type !== ActivityType.CHECKIN ||
      (Boolean(activity.groupId) && !activity.planId) ||
      activity.creationKey === PERSONAL_READING_KEY ||
      activity.status !== ActivityStatus.PUBLISHED ||
      (activity.endAt && activity.endAt <= new Date())
    )
      throw conflict();
    if (activity.ownerId !== actorId) throw forbidden();
    if (activity.groupId) {
      const group = await tx.group.findUnique({ where: { id: activity.groupId } });
      const groupMember = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: activity.groupId, userId } },
      });
      const actorMember = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: activity.groupId, userId: actorId } },
      });
      if (
        group?.status !== GroupStatus.ACTIVE ||
        groupMember?.status !== GroupMemberStatus.ACTIVE ||
        actorMember?.status !== GroupMemberStatus.ACTIVE
      )
        throw conflict();
    }
    await tx.activityMember.upsert({
      where: { activityId_userId: { activityId, userId } },
      create: {
        activityId,
        userId,
        role: ActivityMemberRole.PARTICIPANT,
        status: ActivityMemberStatus.ACTIVE,
        joinedAt: new Date(),
      },
      update: { status: ActivityMemberStatus.ACTIVE, leftAt: null, joinedAt: new Date() },
    });
    await this.log(tx, activityId, actorId, 'ACTIVITY_JOIN_APPROVE', requestId);
    await this.event(tx, activityId, 'Activity.MemberJoined', actorId, requestId, {
      userId,
      source: 'INVITE_APPROVAL',
    });
  }
}
