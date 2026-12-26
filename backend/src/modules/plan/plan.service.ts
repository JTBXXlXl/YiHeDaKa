import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityType,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  PlanStatus,
  Prisma,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { validTimezone } from '../activity/activity-rule.policy';
import type { CreatePlanDto, PlanPageDto, UpdatePlanDto } from './plan.dto';
import { capturePlanRuleVersion } from './plan-rule-version';
import { businessDateAt } from '../statistics/completion-business-day';
import { ContentSafetyService } from '../content-safety/content-safety.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '计划状态冲突', HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

function date(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${field} 格式无效`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    throw invalid(`${field} 日期无效`);
  return parsed;
}

function localDate(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (name: string) => parts.find((item) => item.type === name)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function normalize(body: CreatePlanDto) {
  const name = body.name.trim();
  if ([...name].length < 2 || [...name].length > 60) throw invalid('计划名称长度无效');
  const goal = body.goal?.trim() || null;
  if (goal && [...goal].length > 500) throw invalid('计划目标过长');
  const timezone = validTimezone(body.timezone ?? 'Asia/Shanghai');
  const startDate = date(body.startDate, 'startDate');
  const endDate = body.endDate ? date(body.endDate, 'endDate') : null;
  if (endDate && endDate < startDate) throw invalid('endDate 早于 startDate');
  return { name, goal, timezone, startDate, endDate };
}

@Injectable()
export class PlanService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async lockPlanGroup(tx: Prisma.TransactionClient, id: string) {
    const plan = await tx.plan.findUnique({ where: { id }, select: { groupId: true } });
    if (!plan) throw hidden();
    await tx.$queryRaw`SELECT id FROM groups WHERE id = ${plan.groupId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM plans WHERE id = ${id}::uuid FOR UPDATE`;
  }

  private async groupAccess(
    tx: Prisma.TransactionClient | PrismaService,
    groupId: string,
    userId: string,
  ) {
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      member?.status !== GroupMemberStatus.ACTIVE
    )
      throw hidden();
    return member;
  }

  private async planAccess(
    tx: Prisma.TransactionClient | PrismaService,
    id: string,
    userId: string,
  ) {
    const plan = await tx.plan.findUnique({ where: { id } });
    if (!plan) throw hidden();
    const member = await this.groupAccess(tx, plan.groupId, userId);
    const manager =
      member.role === GroupRole.OWNER ||
      (member.role === GroupRole.ADMIN && plan.creatorId === userId);
    if (plan.status === PlanStatus.DRAFT && !manager) throw hidden();
    return { plan, member, manager };
  }

  private async record(
    tx: Prisma.TransactionClient,
    id: string,
    actorId: string,
    action: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.audit.write(
      {
        actorId,
        action: `PLAN_${action}`,
        targetType: 'Plan',
        targetId: id,
        requestId,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(
      {
        aggregateType: 'Plan',
        aggregateId: id,
        eventType: `Plan.${action}`,
        version: 1,
        requestId,
        payload: { actorId, planId: id, ...payload },
      },
      tx,
    );
  }

  private format(
    plan: {
      id: string;
      groupId: string;
      creatorId: string;
      name: string;
      goal: string | null;
      timezone: string;
      startDate: Date;
      endDate: Date | null;
      status: PlanStatus;
      ruleVersion: number;
      ruleEffectiveAt: Date;
    },
    taskCount: number,
    tasks?: Array<{
      id: string;
      title: string;
      status: string;
      requiredInPlan: boolean | null;
      openToMembers: boolean;
    }>,
  ) {
    return {
      id: plan.id,
      groupId: plan.groupId,
      creatorId: plan.creatorId,
      name: plan.name,
      goal: plan.goal,
      timezone: plan.timezone,
      startDate: plan.startDate.toISOString().slice(0, 10),
      endDate: plan.endDate?.toISOString().slice(0, 10) ?? null,
      status: plan.status,
      ruleVersion: plan.ruleVersion,
      ruleEffectiveAt: plan.ruleEffectiveAt,
      taskCount,
      ...(tasks
        ? {
            tasks: tasks.map((task) => ({
              id: task.id,
              title: task.title,
              status: task.status,
              requiredInPlan: false,
              openToMembers: task.openToMembers,
            })),
          }
        : {}),
    };
  }

  async create(
    userId: string,
    groupId: string,
    body: CreatePlanDto,
    requestId: string,
    key: string | undefined,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw invalid('Idempotency-Key 无效');
    const normalized = normalize(body);
    const member = await this.groupAccess(this.db, groupId, userId);
    if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
    const draft = retryDraft
      ? undefined
      : {
          kind: 'PLAN_EDIT' as const,
          requestKey: createHash('sha256').update(`PLAN_CREATE:${key}`).digest('hex'),
          snapshot: {
            groupId,
            name: normalized.name,
            goal: normalized.goal,
            timezone: normalized.timezone,
            startDate: normalized.startDate.toISOString().slice(0, 10),
            endDate: normalized.endDate?.toISOString().slice(0, 10) ?? null,
          },
        };
    try {
      await this.safety.assertTextAllowed(userId, 3, normalized.name, draft);
      if (normalized.goal) await this.safety.assertTextAllowed(userId, 3, normalized.goal, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          groupId,
          ...normalized,
          startDate: normalized.startDate.toISOString(),
          endDate: normalized.endDate?.toISOString() ?? null,
        }),
      )
      .digest('hex');
    const id = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${key}))::text`;
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts
          WHERE id=${retryDraft.id}::uuid AND user_id=${userId}::uuid
            AND kind='PLAN_EDIT' AND target_id IS NULL
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      const existing = await tx.plan.findUnique({
        where: { creatorId_creationKey: { creatorId: userId, creationKey: key } },
      });
      if (existing) {
        if (existing.creationHash !== hash) throw conflict();
        return existing.id;
      }
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      const member = await this.groupAccess(tx, groupId, userId);
      if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
      const created = await tx.plan.create({
        data: { groupId, creatorId: userId, creationKey: key, creationHash: hash, ...normalized },
      });
      await capturePlanRuleVersion(tx, created.id);
      await this.record(tx, created.id, userId, 'Created', requestId);
      return created.id;
    });
    return this.get(userId, id);
  }

  async list(userId: string, groupId: string, page: PlanPageDto) {
    const member = await this.groupAccess(this.db, groupId, userId);
    const where: Prisma.PlanWhereInput = {
      groupId,
      OR: [
        { status: { not: PlanStatus.DRAFT } },
        ...(member.role === GroupRole.OWNER
          ? [{ status: PlanStatus.DRAFT }]
          : member.role === GroupRole.ADMIN
            ? [{ status: PlanStatus.DRAFT, creatorId: userId }]
            : []),
      ],
    };
    const [total, rows] = await this.db.$transaction([
      this.db.plan.count({ where }),
      this.db.plan.findMany({
        where,
        include: { _count: { select: { activities: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const visibleCounts = rows.length
      ? await this.db.activity.groupBy({
          by: ['planId'],
          where: { planId: { in: rows.map((row) => row.id) }, status: { not: 'DRAFT' } },
          _count: { _all: true },
        })
      : [];
    const visibleByPlan = new Map(visibleCounts.map((item) => [item.planId, item._count._all]));
    return {
      items: rows.map((row) =>
        this.format(
          row,
          member.role === GroupRole.OWNER ||
            (member.role === GroupRole.ADMIN && row.creatorId === userId)
            ? row._count.activities
            : (visibleByPlan.get(row.id) ?? 0),
        ),
      ),
      total,
      page: page.page,
      pageSize: page.pageSize,
    };
  }

  async get(userId: string, id: string) {
    const { plan, manager } = await this.planAccess(this.db, id, userId);
    const taskWhere = { planId: id, ...(manager ? {} : { status: { not: 'DRAFT' as const } }) };
    const [taskCount, tasks] = await this.db.$transaction([
      this.db.activity.count({ where: taskWhere }),
      this.db.activity.findMany({
        where: taskWhere,
        select: { id: true, title: true, status: true, requiredInPlan: true, openToMembers: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return this.format(plan, taskCount, tasks);
  }

  async listTasks(
    userId: string,
    id: string,
    page: { page: number; pageSize: number },
  ) {
    const { manager } = await this.planAccess(this.db, id, userId);
    const where = { planId: id, ...(manager ? {} : { status: { not: 'DRAFT' as const } }) };
    const pageSize = Math.min(Math.max(page.pageSize || 5, 1), 50);
    const pageNo = Math.max(page.page || 1, 1);
    const [total, rows] = await this.db.$transaction([
      this.db.activity.count({ where }),
      this.db.activity.findMany({
        where,
        select: { id: true, title: true, status: true, requiredInPlan: true, openToMembers: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (pageNo - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        requiredInPlan: false,
        openToMembers: task.openToMembers,
      })),
      total,
      page: pageNo,
      pageSize,
    };
  }

  async assertCanEdit(userId: string, id: string): Promise<void> {
    const { plan, manager } = await this.planAccess(this.db, id, userId);
    if (!manager) throw forbidden();
    if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED) throw conflict();
  }

  async update(
    userId: string,
    id: string,
    body: UpdatePlanDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.assertCanEdit(userId, id);
    const draft = retryDraft
      ? undefined
      : { kind: 'PLAN_EDIT' as const, targetId: id, snapshot: body };
    try {
      if (body.name) await this.safety.assertTextAllowed(userId, 3, body.name, draft);
      if (body.goal) await this.safety.assertTextAllowed(userId, 3, body.goal, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    await this.db.$transaction(async (tx) => {
      await this.lockPlanGroup(tx, id);
      const { plan, manager } = await this.planAccess(tx, id, userId);
      if (!manager) throw forbidden();
      if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED)
        throw conflict();
      const normalized = normalize({
        name: body.name ?? plan.name,
        goal: body.goal ?? plan.goal ?? undefined,
        timezone: body.timezone ?? plan.timezone,
        startDate: body.startDate ?? plan.startDate.toISOString().slice(0, 10),
        endDate:
          body.endDate === undefined
            ? plan.endDate?.toISOString().slice(0, 10)
            : (body.endDate ?? undefined),
      });
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts
          WHERE id=${retryDraft.id}::uuid AND user_id=${userId}::uuid
            AND kind='PLAN_EDIT' AND target_id=${id}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      if (
        normalized.name === plan.name &&
        normalized.goal === plan.goal &&
        normalized.timezone === plan.timezone &&
        normalized.startDate.getTime() === plan.startDate.getTime() &&
        normalized.endDate?.getTime() === plan.endDate?.getTime()
      )
        return;
      await this.assertBoundTaskWindows(tx, id, normalized);
      await tx.plan.update({ where: { id }, data: normalized });
      const ruleChanged =
        normalized.timezone !== plan.timezone ||
        normalized.startDate.getTime() !== plan.startDate.getTime() ||
        normalized.endDate?.getTime() !== plan.endDate?.getTime();
      if (ruleChanged) await capturePlanRuleVersion(tx, id);
      await this.record(tx, id, userId, 'Updated', requestId);
    });
    return this.get(userId, id);
  }

  async transition(userId: string, id: string, target: PlanStatus, requestId: string) {
    await this.db.$transaction(async (tx) => {
      if (target === PlanStatus.DRAFT) throw invalid('目标状态无效');
      await this.lockPlanGroup(tx, id);
      const { plan, manager } = await this.planAccess(tx, id, userId);
      if (!manager) throw forbidden();
      if (plan.status === target) return;
      const previous =
        target === PlanStatus.PUBLISHED
          ? PlanStatus.DRAFT
          : target === PlanStatus.ENDED
            ? PlanStatus.PUBLISHED
            : PlanStatus.ENDED;
      if (plan.status !== previous) throw conflict();
      if (
        target === PlanStatus.PUBLISHED &&
        plan.endDate &&
        localDate(new Date(), plan.timezone) > plan.endDate.toISOString().slice(0, 10)
      )
        throw conflict();
      if (target === PlanStatus.PUBLISHED) await this.assertBoundTaskWindows(tx, id, plan);
      const now = new Date();
      await tx.plan.update({
        where: { id },
        data: {
          status: target,
          ...(target === PlanStatus.PUBLISHED
            ? { publishedAt: now }
            : target === PlanStatus.ENDED
              ? { endedAt: now }
              : { archivedAt: now }),
        },
      });
      if (target === PlanStatus.PUBLISHED) {
        await tx.plan.update({ where: { id }, data: { ruleEffectiveAt: now } });
        await tx.planRuleVersion.update({
          where: { planId_version: { planId: id, version: plan.ruleVersion } },
          data: { effectiveAt: now },
        });
        const effectiveDay = businessDateAt(now, plan.timezone);
        await tx.$executeRaw`UPDATE plan_rule_versions
          SET effective_business_date=${effectiveDay}::date
          WHERE plan_id=${id}::uuid AND version=${plan.ruleVersion}`;
      }
      await this.record(
        tx,
        id,
        userId,
        target === PlanStatus.PUBLISHED
          ? 'Published'
          : target === PlanStatus.ENDED
            ? 'Ended'
            : 'Archived',
        requestId,
      );
    });
    return this.get(userId, id);
  }

  async bind(
    userId: string,
    id: string,
    activityId: string,
    _legacyRequiredInPlan: boolean,
    requestId: string,
    mustAlreadyBound = false,
  ) {
    const requiredInPlan = false;
    await this.db.$transaction(async (tx) => {
      await this.lockPlanGroup(tx, id);
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      const { plan, member, manager } = await this.planAccess(tx, id, userId);
      if (!manager) throw forbidden();
      if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED)
        throw conflict();
      const activity = await tx.activity.findUnique({ where: { id: activityId } });
      if (!activity || activity.groupId !== plan.groupId) throw invalid('只能关联本圈任务');
      if (activity.type !== ActivityType.CHECKIN) throw invalid('签到类任务不能加入打卡计划');
      if (member.role === GroupRole.ADMIN && activity.ownerId !== userId) throw forbidden();
      if (mustAlreadyBound && activity.planId !== id) throw hidden();
      if (activity.planId && activity.planId !== id) throw conflict();
      if (activity.planId === id && activity.requiredInPlan === requiredInPlan) return;
      this.assertWindow(plan, activity);
      const effectiveAt = new Date();
      await tx.activity.update({ where: { id: activityId }, data: { planId: id, requiredInPlan } });
      await tx.planTaskChange.create({
        data: {
          activityId,
          fromPlanId: activity.planId,
          toPlanId: id,
          fromRequired: activity.requiredInPlan,
          toRequired: requiredInPlan,
          actorId: userId,
          requestId,
          effectiveAt,
        },
      });
      await capturePlanRuleVersion(tx, id, effectiveAt);
      await this.record(tx, id, userId, 'TaskBound', requestId, { activityId, requiredInPlan });
    });
    return this.get(userId, id);
  }

  async unbind(userId: string, id: string, activityId: string, requestId: string) {
    await this.db.$transaction(async (tx) => {
      await this.lockPlanGroup(tx, id);
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      const { plan, member, manager } = await this.planAccess(tx, id, userId);
      if (!manager) throw forbidden();
      if (plan.status !== PlanStatus.DRAFT && plan.status !== PlanStatus.PUBLISHED)
        throw conflict();
      const activity = await tx.activity.findUnique({ where: { id: activityId } });
      if (!activity) throw hidden();
      if (member.role === GroupRole.ADMIN && activity.ownerId !== userId) throw forbidden();
      if (activity.planId === null) {
        const last = await tx.planTaskChange.findFirst({
          where: { activityId },
          orderBy: [{ effectiveAt: 'desc' }, { id: 'desc' }],
        });
        if (last?.fromPlanId === id && last.toPlanId === null) return;
      }
      if (activity.planId !== id) throw hidden();
      const effectiveAt = new Date();
      await tx.activity.update({
        where: { id: activityId },
        data: { planId: null, requiredInPlan: null },
      });
      await tx.planTaskChange.create({
        data: {
          activityId,
          fromPlanId: id,
          toPlanId: null,
          fromRequired: activity.requiredInPlan,
          toRequired: null,
          actorId: userId,
          requestId,
          effectiveAt,
        },
      });
      await capturePlanRuleVersion(tx, id, effectiveAt);
      await this.record(tx, id, userId, 'TaskUnbound', requestId, { activityId });
    });
    return this.get(userId, id);
  }

  private assertWindow(
    plan: { startDate: Date; endDate: Date | null; timezone: string },
    activity: { startAt: Date; endAt: Date | null },
  ) {
    const planStart = plan.startDate.toISOString().slice(0, 10);
    const planEnd = plan.endDate?.toISOString().slice(0, 10);
    if (activity.endAt && localDate(activity.endAt, plan.timezone) < planStart)
      throw invalid('任务时间与计划时间没有重叠');
    if (planEnd && localDate(activity.startAt, plan.timezone) > planEnd)
      throw invalid('任务时间与计划时间没有重叠');
  }

  private async assertBoundTaskWindows(
    tx: Prisma.TransactionClient,
    id: string,
    plan: { startDate: Date; endDate: Date | null; timezone: string },
  ) {
    const tasks = await tx.activity.findMany({
      where: { planId: id },
      select: { startAt: true, endAt: true },
    });
    for (const task of tasks) this.assertWindow(plan, task);
  }
}
