import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityJoinPolicy,
  ActivityType,
  ActivityVisibility,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  Prisma,
  TemplateScope,
  TemplateStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ActivityService } from '../activity/activity.service';
import {
  ActivityRulePolicy,
  validTimezone,
  type NormalizedActivityRule,
} from '../activity/activity-rule.policy';
import type { ActivityRuleInputDto, CreateActivityDto } from '../activity/activity.dto';
import type {
  CreateFromTemplateDto,
  CreateTemplateDto,
  TemplateListDto,
  UpdateTemplateDto,
} from './template.dto';
import { ContentSafetyService } from '../content-safety/content-safety.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '模板不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '模板状态冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '模板参数无效', HttpStatus.BAD_REQUEST);
type Snapshot = {
  timezone: string;
  visibility: ActivityVisibility;
  joinPolicy: ActivityJoinPolicy;
  rules: NormalizedActivityRule;
};

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stable(item)]),
    );
  return value;
}

function publicTemplate(row: {
  id: string;
  scope: TemplateScope;
  activityType: ActivityType;
  ownerGroupId: string | null;
  categoryId: string;
  name: string;
  description: string | null;
  titleTemplate: string;
  ruleSnapshot: Prisma.JsonValue;
  status: TemplateStatus;
  version: number;
  usageCount: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    scope: row.scope,
    activityType: row.activityType,
    groupId: row.ownerGroupId,
    categoryId: row.categoryId,
    name: row.name,
    description: row.description,
    titleTemplate: row.titleTemplate,
    ruleSnapshot: row.ruleSnapshot,
    status: row.status,
    version: row.version,
    usageCount: row.usageCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class TemplateService {
  constructor(
    private readonly db: PrismaService,
    private readonly activities: ActivityService,
    private readonly policy: ActivityRulePolicy,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async groupAccess(
    tx: Prisma.TransactionClient | PrismaService,
    groupId: string,
    userId: string,
    manager: boolean,
  ) {
    const group = await tx.group.findUnique({ where: { id: groupId }, select: { status: true } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (group?.status !== GroupStatus.ACTIVE || member?.status !== GroupMemberStatus.ACTIVE)
      throw hidden();
    if (manager && member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN)
      throw forbidden();
  }

  private snapshot(
    type: ActivityType,
    value: {
      timezone?: string;
      visibility?: ActivityVisibility;
      joinPolicy?: ActivityJoinPolicy;
      rules?: ActivityRuleInputDto;
    },
    previous?: Snapshot,
  ): Snapshot {
    const timezone = validTimezone(value.timezone ?? previous?.timezone ?? 'Asia/Shanghai');
    const rules = this.policy.normalize(
      type,
      value.rules,
      timezone,
      new Date(),
      null,
      previous?.rules,
    );
    return {
      timezone,
      visibility: value.visibility ?? previous?.visibility ?? ActivityVisibility.PRIVATE,
      joinPolicy: value.joinPolicy ?? previous?.joinPolicy ?? ActivityJoinPolicy.APPROVAL,
      rules,
    };
  }

  private clean(value: string, min: number, max: number) {
    const trimmed = value.trim();
    if ([...trimmed].length < min || [...trimmed].length > max) throw invalid();
    return trimmed;
  }

  private async event(
    tx: Prisma.TransactionClient,
    id: string,
    eventType: string,
    actorId: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.outbox.enqueue(
      {
        aggregateType: 'ActivityTemplate',
        aggregateId: id,
        eventType,
        version: 1,
        requestId,
        payload: { templateId: id, actorId, ...payload },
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
      { actorId, action, targetType: 'ActivityTemplate', targetId: id, requestId },
      tx,
    );
  }

  async categories() {
    const items = await this.db.templateCategory.findMany({
      where: { status: 'ACTIVE' },
      orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
      select: { id: true, code: true, name: true, displayOrder: true },
    });
    return { items };
  }

  private visible(userId: string): Prisma.ActivityTemplateWhereInput {
    return {
      status: TemplateStatus.ACTIVE,
      category: { status: 'ACTIVE' },
      OR: [
        { scope: TemplateScope.OFFICIAL },
        { scope: TemplateScope.PERSONAL, ownerUserId: userId },
        {
          scope: TemplateScope.GROUP,
          ownerGroup: {
            is: {
              status: GroupStatus.ACTIVE,
              members: { some: { userId, status: GroupMemberStatus.ACTIVE } },
            },
          },
        },
      ],
    };
  }

  async list(userId: string, query: TemplateListDto) {
    const where: Prisma.ActivityTemplateWhereInput = {
      AND: [
        this.visible(userId),
        query.scope ? { scope: query.scope } : {},
        query.categoryId ? { categoryId: query.categoryId } : {},
        query.activityType ? { activityType: query.activityType } : {},
      ],
    };
    const [total, items] = await this.db.$transaction([
      this.db.activityTemplate.count({ where }),
      this.db.activityTemplate.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items: items.map(publicTemplate), total, page: query.page, pageSize: query.pageSize };
  }

  async get(userId: string, id: string) {
    const template = await this.db.activityTemplate.findFirst({
      where: { id, ...this.visible(userId) },
    });
    if (!template) throw hidden();
    return publicTemplate(template);
  }

  async assertCanCreate(userId: string, body: CreateTemplateDto): Promise<void> {
    if (body.scope === TemplateScope.OFFICIAL) throw forbidden();
    if ((body.scope === TemplateScope.GROUP) !== Boolean(body.groupId)) throw invalid();
    const category = await this.db.templateCategory.findUnique({ where: { id: body.categoryId } });
    if (category?.status !== 'ACTIVE') throw hidden();
    if (body.groupId) await this.groupAccess(this.db, body.groupId, userId, true);
  }

  async create(
    userId: string,
    body: CreateTemplateDto,
    requestId: string,
    key: string | undefined,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw invalid();
    await this.assertCanCreate(userId, body);
    const draft = {
      kind: 'TEMPLATE_EDIT' as const,
      requestKey: createHash('sha256').update(`TEMPLATE_CREATE:${key}`).digest('hex'),
      snapshot: { ...body, creationKey: key },
    };
    try {
      await this.safety.assertTextAllowed(userId, 3, body.name, retryDraft ? undefined : draft);
      if (body.description)
        await this.safety.assertTextAllowed(
          userId,
          3,
          body.description,
          retryDraft ? undefined : draft,
        );
      await this.safety.assertTextAllowed(
        userId,
        3,
        body.titleTemplate,
        retryDraft ? undefined : draft,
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
    const creationHash = createHash('sha256')
      .update(
        JSON.stringify(
          stable({
            scope: body.scope,
            groupId: body.groupId ?? null,
            categoryId: body.categoryId,
            activityType: body.activityType,
            name: body.name,
            description: body.description ?? null,
            titleTemplate: body.titleTemplate,
            timezone: body.timezone ?? null,
            visibility: body.visibility ?? null,
            joinPolicy: body.joinPolicy ?? null,
            rules: body.rules ?? null,
          }),
        ),
      )
      .digest('hex');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${key}))::text`;
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='TEMPLATE_EDIT' AND target_id IS NULL
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      const existing = await tx.activityTemplate.findUnique({
        where: { createdByUserId_creationKey: { createdByUserId: userId, creationKey: key } },
      });
      if (existing) {
        if (existing.creationHash !== creationHash) throw conflict();
        return publicTemplate(existing);
      }
      const category = await tx.templateCategory.findUnique({ where: { id: body.categoryId } });
      if (category?.status !== 'ACTIVE') throw hidden();
      if (body.groupId) await this.groupAccess(tx, body.groupId, userId, true);
      const row = await tx.activityTemplate.create({
        data: {
          scope: body.scope,
          activityType: body.activityType,
          ownerUserId: body.scope === TemplateScope.PERSONAL ? userId : null,
          ownerGroupId: body.groupId ?? null,
          categoryId: body.categoryId,
          createdByUserId: userId,
          creationKey: key,
          creationHash,
          name: this.clean(body.name, 2, 100),
          titleTemplate: this.clean(body.titleTemplate, 2, 100),
          description: body.description ? this.clean(body.description, 0, 500) : null,
          ruleSnapshot: this.snapshot(body.activityType, body) as unknown as Prisma.InputJsonValue,
        },
      });
      await this.log(tx, row.id, userId, 'TEMPLATE_CREATE', requestId);
      await this.event(tx, row.id, 'Template.Created', userId, requestId, {
        scope: row.scope,
        version: 1,
      });
      return publicTemplate(row);
    });
  }

  async assertCanEdit(userId: string, id: string): Promise<void> {
    const current = await this.db.activityTemplate.findUnique({ where: { id } });
    if (
      !current ||
      current.scope === TemplateScope.OFFICIAL ||
      current.status !== TemplateStatus.ACTIVE
    )
      throw hidden();
    if (current.scope === TemplateScope.PERSONAL && current.ownerUserId !== userId) throw hidden();
    if (current.ownerGroupId) await this.groupAccess(this.db, current.ownerGroupId, userId, true);
  }

  async update(
    userId: string,
    id: string,
    body: UpdateTemplateDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.assertCanEdit(userId, id);
    if (body.categoryId) {
      const category = await this.db.templateCategory.findUnique({
        where: { id: body.categoryId },
      });
      if (category?.status !== 'ACTIVE') throw hidden();
    }
    const draft = retryDraft
      ? undefined
      : { kind: 'TEMPLATE_EDIT' as const, targetId: id, snapshot: body };
    try {
      if (body.name) await this.safety.assertTextAllowed(userId, 3, body.name, draft);
      if (body.description) await this.safety.assertTextAllowed(userId, 3, body.description, draft);
      if (body.titleTemplate)
        await this.safety.assertTextAllowed(userId, 3, body.titleTemplate, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activity_templates WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.activityTemplate.findUnique({ where: { id } });
      if (!row || row.scope === TemplateScope.OFFICIAL || row.status !== TemplateStatus.ACTIVE)
        throw hidden();
      if (row.scope === TemplateScope.PERSONAL && row.ownerUserId !== userId) throw hidden();
      if (row.ownerGroupId) await this.groupAccess(tx, row.ownerGroupId, userId, true);
      if (body.categoryId) {
        const category = await tx.templateCategory.findUnique({ where: { id: body.categoryId } });
        if (category?.status !== 'ACTIVE') throw hidden();
      }
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='TEMPLATE_EDIT' AND target_id=${id}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      const previous = row.ruleSnapshot as unknown as Snapshot;
      const snapshotChanged = ['timezone', 'visibility', 'joinPolicy', 'rules'].some((field) =>
        Object.prototype.hasOwnProperty.call(body, field),
      );
      const next = {
        name: body.name === undefined ? row.name : this.clean(body.name, 2, 100),
        description:
          body.description === undefined ? row.description : this.clean(body.description, 0, 500),
        titleTemplate:
          body.titleTemplate === undefined
            ? row.titleTemplate
            : this.clean(body.titleTemplate, 2, 100),
        categoryId: body.categoryId ?? row.categoryId,
        ruleSnapshot: snapshotChanged ? this.snapshot(row.activityType, body, previous) : previous,
      };
      if (
        row.name === next.name &&
        row.description === next.description &&
        row.titleTemplate === next.titleTemplate &&
        row.categoryId === next.categoryId &&
        JSON.stringify(row.ruleSnapshot) === JSON.stringify(next.ruleSnapshot)
      )
        return publicTemplate(row);
      const updated = await tx.activityTemplate.update({
        where: { id },
        data: {
          ...next,
          ruleSnapshot: next.ruleSnapshot as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      await this.log(tx, id, userId, 'TEMPLATE_UPDATE', requestId);
      await this.event(tx, id, 'Template.Updated', userId, requestId, { version: updated.version });
      return publicTemplate(updated);
    });
  }

  async archive(userId: string, id: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activity_templates WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.activityTemplate.findUnique({ where: { id } });
      if (!row || row.scope === TemplateScope.OFFICIAL) throw hidden();
      if (row.scope === TemplateScope.PERSONAL && row.ownerUserId !== userId) throw hidden();
      if (row.ownerGroupId) await this.groupAccess(tx, row.ownerGroupId, userId, true);
      if (row.status === TemplateStatus.ARCHIVED) return { id, status: row.status };
      if (row.status !== TemplateStatus.ACTIVE) throw conflict();
      await tx.activityTemplate.update({
        where: { id },
        data: { status: TemplateStatus.ARCHIVED },
      });
      await this.log(tx, id, userId, 'TEMPLATE_ARCHIVE', requestId);
      await this.event(tx, id, 'Template.Archived', userId, requestId);
      return { id, status: TemplateStatus.ARCHIVED };
    });
  }

  async createActivity(
    userId: string,
    id: string,
    body: CreateFromTemplateDto,
    requestId: string,
    key: string | undefined,
  ) {
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw invalid();
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          templateId: id,
          title: body.title ?? null,
          groupId: body.groupId ?? null,
          ...(body.planId ? { planId: body.planId } : {}),
          targetCheckinDays: body.targetCheckinDays,
        }),
      )
      .digest('hex');
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${key}))::text`;
      const existing = await tx.activity.findUnique({
        where: { ownerId_creationKey: { ownerId: userId, creationKey: key } },
      });
      if (existing) {
        if (existing.sourceTemplateId !== id || existing.sourceTemplateRequestHash !== requestHash)
          throw conflict();
        return existing.id;
      }
      await tx.$queryRaw`SELECT id FROM activity_templates WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.activityTemplate.findUnique({
        where: { id },
        include: { category: true },
      });
      if (!row || row.status !== TemplateStatus.ACTIVE || row.category.status !== 'ACTIVE')
        throw hidden();
      if (row.scope === TemplateScope.PERSONAL && row.ownerUserId !== userId) throw hidden();
      if (row.ownerGroupId) await this.groupAccess(tx, row.ownerGroupId, userId, false);
      if (body.groupId && body.groupId !== row.ownerGroupId) throw forbidden();
      const snapshot = row.ruleSnapshot as unknown as Snapshot;
      const rules = JSON.parse(JSON.stringify(snapshot.rules)) as ActivityRuleInputDto;
      const input: CreateActivityDto & { timezone?: string } = {
        type: row.activityType,
        title: body.title ?? row.titleTemplate,
        description: row.description ?? undefined,
        groupId: body.groupId,
        planId: body.planId,
        timezone: snapshot.timezone,
        targetCheckinDays: body.targetCheckinDays,
        visibility: snapshot.visibility,
        joinPolicy: snapshot.joinPolicy,
        rules,
      };
      const created = await this.activities.createInTransaction(tx, userId, input, requestId, key, {
        templateId: id,
        version: row.version,
        requestHash,
      });
      if (created.created) {
        await tx.activityTemplate.update({ where: { id }, data: { usageCount: { increment: 1 } } });
        await this.log(tx, id, userId, 'TEMPLATE_USED', requestId);
        await this.event(tx, id, 'Template.Used', userId, requestId, {
          activityId: created.id,
          version: row.version,
        });
      }
      return created.id;
    });
    return this.activities.get(userId, result);
  }
}
