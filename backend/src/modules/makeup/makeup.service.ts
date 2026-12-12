import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityStatus,
  ActivityType,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  MakeupRequestStatus,
  Prisma,
  type MakeupRequest,
  type MakeupRule,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { assertMakeupTarget, makeupDeadline, parseMakeupDay } from './makeup-date.policy';
import type {
  CreateMakeupRequestDto,
  MakeupPageQueryDto,
  ReviewMakeupRequestDto,
  UpsertMakeupRuleDto,
} from './makeup.dto';

const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '补卡资源不存在', HttpStatus.NOT_FOUND);
const conflict = () => new AppException(ErrorCode.CONFLICT, '补卡状态冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '补卡参数无效', HttpStatus.BAD_REQUEST);
const expired = () =>
  new AppException(ErrorCode.MAKEUP_WINDOW_EXPIRED, '补卡窗口已结束', HttpStatus.CONFLICT);
const quota = () =>
  new AppException(ErrorCode.MAKEUP_QUOTA_EXCEEDED, '补卡额度已用尽', HttpStatus.CONFLICT);

const defaultRule = {
  enabled: false,
  requestWindowDays: 7,
  monthlyQuota: 1,
  activityQuota: null,
  requiresApproval: true,
  restoreStreak: false,
  countForLeaderboard: false,
} as const;

@Injectable()
export class MakeupService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async activity(
    activityId: string,
    userId: string,
    manage = false,
    tx: Prisma.TransactionClient = this.db,
  ) {
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      include: {
        rule: true,
        makeupRule: true,
        members: { where: { userId } },
        group: { include: { members: { where: { userId } } } },
      },
    });
    if (!activity || activity.type !== ActivityType.CHECKIN) throw hidden();

    if (manage) {
      if (activity.groupId) {
        const gm = activity.group?.members[0];
        if (
          activity.group?.status !== GroupStatus.ACTIVE ||
          gm?.status !== GroupMemberStatus.ACTIVE ||
          gm?.role !== GroupRole.OWNER
        )
          throw hidden();
        return activity;
      }
      if (activity.ownerId !== userId || activity.members[0]?.status !== 'ACTIVE') throw hidden();
      return activity;
    }

    if (!activity.group && activity.members[0]?.status !== 'ACTIVE') throw hidden();
    if (
      activity.group &&
      (activity.group.status !== GroupStatus.ACTIVE ||
        activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE)
    )
      throw hidden();
    if (activity.group && !activity.openToMembers && activity.members[0]?.status !== 'ACTIVE')
      throw new AppException(
        ErrorCode.ACTIVITY_MEMBERSHIP_REQUIRED,
        '请先通过邀请加入本任务',
        HttpStatus.FORBIDDEN,
      );
    return activity;
  }

  private projectRule(activityId: string, rule: MakeupRule | null) {
    return {
      activityId,
      enabled: rule?.enabled ?? defaultRule.enabled,
      requestWindowDays: rule?.requestWindowDays ?? defaultRule.requestWindowDays,
      monthlyQuota: rule ? rule.monthlyQuota : defaultRule.monthlyQuota,
      activityQuota: rule ? rule.activityQuota : defaultRule.activityQuota,
      requiresApproval: rule?.requiresApproval ?? defaultRule.requiresApproval,
      restoreStreak: rule?.restoreStreak ?? defaultRule.restoreStreak,
      countForLeaderboard: rule?.countForLeaderboard ?? defaultRule.countForLeaderboard,
      version: rule?.version ?? 0,
    };
  }

  private projectRequest(
    row: MakeupRequest & { record?: { submissionId: string } | null },
    now = new Date(),
  ) {
    return {
      id: row.id,
      activityId: row.activityId,
      userId: row.userId,
      targetDate: row.targetDate.toISOString().slice(0, 10),
      status:
        row.expiresAt <= now && (row.status === 'PENDING' || row.status === 'APPROVED')
          ? 'EXPIRED'
          : row.status,
      expiresAt: row.expiresAt,
      reason: row.reason,
      reviewComment: row.reviewComment,
      reviewedAt: row.reviewedAt,
      submissionId: row.record?.submissionId ?? null,
    };
  }

  async getRule(activityId: string, userId: string) {
    const activity = await this.activity(activityId, userId);
    return this.projectRule(activityId, activity.makeupRule);
  }

  async upsertRule(
    activityId: string,
    userId: string,
    input: UpsertMakeupRuleDto,
    requestId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      const activity = await this.activity(activityId, userId, true, tx);
      if (activity.status === ActivityStatus.DRAFT || activity.status === ActivityStatus.ARCHIVED)
        throw conflict();
      const data = {
        enabled: input.enabled,
        requestWindowDays: input.requestWindowDays,
        monthlyQuota: input.monthlyQuota === undefined ? 1 : input.monthlyQuota,
        activityQuota: input.activityQuota ?? null,
        requiresApproval: activity.groupId ? true : input.requiresApproval,
        restoreStreak: input.restoreStreak,
        countForLeaderboard: input.countForLeaderboard,
      };
      const prior = activity.makeupRule;
      if (
        prior &&
        Object.entries(data).every(([key, value]) => prior[key as keyof typeof data] === value)
      )
        return this.projectRule(activityId, prior);
      if (data.monthlyQuota !== null || data.activityQuota !== null) {
        const reservations = await tx.makeupRequest.groupBy({
          by: ['userId', 'targetDate'],
          where: {
            activityId,
            status: { in: ['PENDING', 'APPROVED', 'COMPLETED'] },
            OR: [{ status: 'COMPLETED' }, { expiresAt: { gt: new Date() } }],
          },
          _count: { _all: true },
        });
        const counts = new Map<string, number>();
        for (const item of reservations) {
          const month = `${item.userId}:${item.targetDate.toISOString().slice(0, 7)}`;
          counts.set(month, (counts.get(month) ?? 0) + item._count._all);
        }
        if (
          data.monthlyQuota !== null &&
          [...counts.values()].some((count) => count > data.monthlyQuota!)
        )
          throw quota();
        if (data.activityQuota !== null) {
          const perUser = new Map<string, number>();
          for (const item of reservations)
            perUser.set(item.userId, (perUser.get(item.userId) ?? 0) + item._count._all);
          if ([...perUser.values()].some((count) => count > data.activityQuota!)) throw quota();
        }
      }
      const rule = await tx.makeupRule.upsert({
        where: { activityId },
        create: { activityId, ...data },
        update: { ...data, version: { increment: 1 } },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'MAKEUP_RULE_UPDATED',
          targetType: 'Activity',
          targetId: activityId,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'Activity',
          aggregateId: activityId,
          eventType: 'Makeup.RuleUpdated',
          version: 1,
          requestId,
          payload: { activityId, actorId: userId, ruleVersion: rule.version },
        },
        tx,
      );
      return this.projectRule(activityId, rule);
    });
  }

  async request(
    activityId: string,
    userId: string,
    input: CreateMakeupRequestDto,
    key: string,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!KEY.test(key)) throw invalid();
    const target = parseMakeupDay(input.targetDate);
    const reason = input.reason?.trim() || null;
    const hash = createHash('sha256')
      .update(JSON.stringify({ activityId, targetDate: input.targetDate, reason }))
      .digest('hex');
    const replay = await this.db.makeupRequest.findUnique({
      where: { userId_requestKey: { userId, requestKey: key } },
      include: { record: true },
    });
    if (replay) {
      if (retryDraft) throw conflict();
      if (replay.requestHash !== hash) throw conflict();
      return this.projectRequest(replay);
    }
    const current = await this.activity(activityId, userId);
    const now = new Date();
    if (!['PUBLISHED', 'ENDED'].includes(current.status) || !current.makeupRule?.enabled)
      throw conflict();
    assertMakeupTarget(current, input.targetDate, now);
    if (
      now >=
      makeupDeadline(input.targetDate, current.makeupRule.requestWindowDays, current.timezone)
    )
      throw expired();
    const reservedBeforeReview: Prisma.MakeupRequestWhereInput = {
      activityId,
      userId,
      status: { in: ['PENDING', 'APPROVED', 'COMPLETED'] },
      OR: [{ status: 'COMPLETED' }, { expiresAt: { gt: now } }],
    };
    if (
      await this.db.makeupRequest.count({
        where: { ...reservedBeforeReview, targetDate: target },
      })
    )
      throw conflict();
    if (
      await this.db.checkinSubmission.count({
        where: { activityId, userId, targetDate: target, status: 'VALID' },
      })
    )
      throw conflict();
    if (
      current.makeupRule.activityQuota !== null &&
      (await this.db.makeupRequest.count({ where: reservedBeforeReview })) >=
        current.makeupRule.activityQuota
    )
      throw quota();
    const monthStartBeforeReview = new Date(
      Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1),
    );
    const nextMonthBeforeReview = new Date(
      Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 1),
    );
    if (
      current.makeupRule.monthlyQuota !== null &&
      (await this.db.makeupRequest.count({
        where: {
          ...reservedBeforeReview,
          targetDate: { gte: monthStartBeforeReview, lt: nextMonthBeforeReview },
        },
      })) >= current.makeupRule.monthlyQuota
    )
      throw quota();
    if (reason) {
      try {
        await this.safety.assertTextAllowed(
          userId,
          3,
          reason,
          retryDraft
            ? undefined
            : {
                kind: 'MAKEUP_ACTION',
                targetId: activityId,
                requestKey: createHash('sha256').update(`MAKEUP_REQUEST:${key}`).digest('hex'),
                snapshot: { targetDate: input.targetDate, reason, creationKey: key },
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
        const activity = await this.activity(activityId, userId, false, tx);
        const now = new Date();
        if (!['PUBLISHED', 'ENDED'].includes(activity.status) || !activity.makeupRule?.enabled)
          throw conflict();
        assertMakeupTarget(activity, input.targetDate, now);
        const expiresAt = makeupDeadline(
          input.targetDate,
          activity.makeupRule.requestWindowDays,
          activity.timezone,
        );
        if (now >= expiresAt) throw expired();
        const prior = await tx.makeupRequest.findUnique({
          where: { userId_requestKey: { userId, requestKey: key } },
          include: { record: true },
        });
        if (prior) {
          if (retryDraft) throw conflict();
          if (prior.requestHash !== hash) throw conflict();
          return this.projectRequest(prior);
        }
        if (retryDraft) {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
              AND user_id=${userId}::uuid AND kind='MAKEUP_ACTION'
              AND target_id=${activityId}::uuid AND updated_at=${retryDraft.updatedAt}
              AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1)
            throw new AppException(ErrorCode.CONFLICT, '修改稿已变化或过期', HttpStatus.CONFLICT);
        }
        await tx.makeupRequest.updateMany({
          where: {
            activityId,
            userId,
            targetDate: target,
            status: { in: ['PENDING', 'APPROVED'] },
            expiresAt: { lte: now },
          },
          data: { status: 'EXPIRED' },
        });
        if (
          await tx.makeupRequest.count({
            where: {
              activityId,
              userId,
              targetDate: target,
              status: { in: ['PENDING', 'APPROVED', 'COMPLETED'] },
            },
          })
        )
          throw conflict();
        if (
          await tx.checkinSubmission.count({
            where: { activityId, userId, targetDate: target, status: 'VALID' },
          })
        )
          throw conflict();
        const reserved: Prisma.MakeupRequestWhereInput = {
          activityId,
          userId,
          status: { in: ['PENDING', 'APPROVED', 'COMPLETED'] },
          OR: [{ status: 'COMPLETED' }, { expiresAt: { gt: now } }],
        };
        const rule = activity.makeupRule;
        if (
          rule.activityQuota !== null &&
          (await tx.makeupRequest.count({ where: reserved })) >= rule.activityQuota
        )
          throw quota();
        const monthStart = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1));
        const nextMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 1));
        if (
          rule.monthlyQuota !== null &&
          (await tx.makeupRequest.count({
            where: { ...reserved, targetDate: { gte: monthStart, lt: nextMonth } },
          })) >= rule.monthlyQuota
        )
          throw quota();
        if (activity.group && activity.members[0]?.status !== 'ACTIVE')
          await tx.activityMember.upsert({
            where: { activityId_userId: { activityId, userId } },
            create: { activityId, userId, status: 'ACTIVE', joinedAt: now },
            update: { status: 'ACTIVE', joinedAt: now },
          });
        const created = await tx.makeupRequest.create({
          data: {
            activityId,
            userId,
            targetDate: target,
            reason,
            status: activity.groupId || rule.requiresApproval ? 'PENDING' : 'APPROVED',
            expiresAt,
            requestKey: key,
            requestHash: hash,
            ruleVersion: rule.version,
            countForStreak: rule.restoreStreak,
            countForLeaderboard: rule.countForLeaderboard,
          },
        });
        await this.audit.write(
          {
            actorId: userId,
            action: 'MAKEUP_REQUESTED',
            targetType: 'MakeupRequest',
            targetId: created.id,
            requestId,
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'MakeupRequest',
            aggregateId: created.id,
            eventType: 'Makeup.Requested',
            version: 1,
            requestId,
            payload: {
              requestId: created.id,
              activityId,
              userId,
              targetDate: input.targetDate,
              status: created.status,
            },
          },
          tx,
        );
        return this.projectRequest(created);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.db.makeupRequest.findUnique({
          where: { userId_requestKey: { userId, requestKey: key } },
          include: { record: true },
        });
        if (duplicate && duplicate.requestHash === hash) return this.projectRequest(duplicate);
        throw conflict();
      }
      throw error;
    }
  }

  async review(
    id: string,
    userId: string,
    action: 'APPROVED' | 'REJECTED',
    input: ReviewMakeupRequestDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    const comment = input.comment?.trim() || null;
    if (action === 'REJECTED' && !comment) throw invalid();
    const found = await this.db.makeupRequest.findUnique({ where: { id } });
    if (!found) throw hidden();
    await this.activity(found.activityId, userId, true);
    if (found.status === action && found.reviewComment === comment) {
      if (retryDraft) throw conflict();
      return this.projectRequest(found);
    }
    if (found.status !== MakeupRequestStatus.PENDING) throw conflict();
    if (new Date() >= found.expiresAt) throw expired();
    if (comment) {
      try {
        await this.safety.assertTextAllowed(
          userId,
          3,
          comment,
          retryDraft
            ? undefined
            : {
                kind: 'MAKEUP_ACTION',
                targetId: id,
                requestKey: createHash('sha256')
                  .update(`MAKEUP_REVIEW:${id}:${action}`)
                  .digest('hex'),
                snapshot: { action, comment },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${found.activityId}::uuid FOR UPDATE`;
      await this.activity(found.activityId, userId, true, tx);
      await tx.$queryRaw`SELECT id FROM makeup_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.makeupRequest.findUniqueOrThrow({
        where: { id },
        include: { record: true },
      });
      if (row.status === action && row.reviewComment === comment) {
        if (retryDraft) throw conflict();
        return this.projectRequest(row);
      }
      if (row.status !== MakeupRequestStatus.PENDING) throw conflict();
      if (new Date() >= row.expiresAt) throw expired();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='MAKEUP_ACTION'
            AND target_id=${id}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(ErrorCode.CONFLICT, '修改稿已变化或过期', HttpStatus.CONFLICT);
      }
      const updated = await tx.makeupRequest.update({
        where: { id },
        data: {
          status: action,
          reviewerId: userId,
          reviewComment: comment,
          reviewedAt: new Date(),
        },
        include: { record: true },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: action === 'APPROVED' ? 'MAKEUP_APPROVED' : 'MAKEUP_REJECTED',
          targetType: 'MakeupRequest',
          targetId: id,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'MakeupRequest',
          aggregateId: id,
          eventType: action === 'APPROVED' ? 'Makeup.Approved' : 'Makeup.Rejected',
          version: 1,
          requestId,
          payload: {
            requestId: id,
            activityId: row.activityId,
            userId: row.userId,
            reviewerId: userId,
            targetDate: row.targetDate.toISOString().slice(0, 10),
          },
        },
        tx,
      );
      return this.projectRequest(updated);
    });
  }

  async assertReviewAccess(id: string, userId: string): Promise<void> {
    const found = await this.db.makeupRequest.findUnique({ where: { id } });
    if (!found) throw hidden();
    await this.activity(found.activityId, userId, true);
    if (found.status !== MakeupRequestStatus.PENDING) throw conflict();
    if (new Date() >= found.expiresAt) throw expired();
  }

  async listOwn(userId: string, query: MakeupPageQueryDto) {
    const status = this.statusFilter(query.status);
    const where: Prisma.MakeupRequestWhereInput = {
      userId,
      ...status,
    };
    const [total, rows] = await this.db.$transaction([
      this.db.makeupRequest.count({ where }),
      this.db.makeupRequest.findMany({
        where,
        include: { record: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => this.projectRequest(row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listActivity(activityId: string, userId: string, query: MakeupPageQueryDto) {
    await this.activity(activityId, userId, true);
    const status = this.statusFilter(query.status);
    const where: Prisma.MakeupRequestWhereInput = {
      activityId,
      ...status,
    };
    const [total, rows] = await this.db.$transaction([
      this.db.makeupRequest.count({ where }),
      this.db.makeupRequest.findMany({
        where,
        include: { record: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => this.projectRequest(row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async requestForSubmission(id: string, userId: string) {
    const row = await this.db.makeupRequest.findUnique({ where: { id } });
    if (!row || row.userId !== userId) throw hidden();
    return row;
  }

  private statusFilter(status?: MakeupRequestStatus): Prisma.MakeupRequestWhereInput {
    if (!status) return {};
    const now = new Date();
    if (status === 'EXPIRED')
      return {
        OR: [
          { status: 'EXPIRED' },
          { status: { in: ['PENDING', 'APPROVED'] }, expiresAt: { lte: now } },
        ],
      };
    if (status === 'PENDING' || status === 'APPROVED') return { status, expiresAt: { gt: now } };
    return { status };
  }
}
