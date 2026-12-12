import { HttpStatus, Injectable } from '@nestjs/common';
import { GroupMemberStatus, GroupRole, GroupStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '分组名称无效', HttpStatus.BAD_REQUEST);

type CategoryRow = { id: string; name: string; created_at: Date; updated_at: Date };
type MemberRow = { id: string; role: GroupRole; status: GroupMemberStatus };

@Injectable()
export class GroupMemberCategoryService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async access(
    tx: Prisma.TransactionClient | PrismaService,
    groupId: string,
    actorId: string,
    write: boolean,
  ) {
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const actor = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: actorId } },
    });
    if (!group || group.status !== GroupStatus.ACTIVE || actor?.status !== GroupMemberStatus.ACTIVE)
      throw hidden();
    if (write && actor.role !== GroupRole.OWNER && actor.role !== GroupRole.ADMIN) {
      const grants = await tx.$queryRaw<
        { member_id: string }[]
      >`SELECT member_id FROM group_member_capability_grants WHERE member_id = ${actor.id}::uuid AND capability = 'MANAGE_CATEGORIES'`;
      if (!grants.length) throw forbidden();
    }
    if (!write && actor.role === GroupRole.MEMBER && !group.showMemberList) throw forbidden();
  }

  private async event(
    tx: Prisma.TransactionClient,
    groupId: string,
    actorId: string,
    categoryId: string,
    action: string,
    requestId: string,
    targetUserId?: string,
  ) {
    await this.audit.write(
      {
        actorId,
        action,
        targetType: 'GroupMemberCategory',
        targetId: categoryId,
        requestId,
        metadata: { groupId, ...(targetUserId ? { targetUserId } : {}) },
      },
      tx,
    );
    const suffix = action.slice('GROUP_MEMBER_CATEGORY_'.length).toLowerCase();
    await this.outbox.enqueue(
      {
        aggregateType: 'Group',
        aggregateId: groupId,
        eventType: `Group.MemberCategory${suffix[0].toUpperCase()}${suffix.slice(1)}`,
        version: 1,
        requestId,
        payload: { actorId, categoryId, ...(targetUserId ? { targetUserId } : {}) },
      },
      tx,
    );
  }

  async list(actorId: string, groupId: string) {
    return this.db.$transaction(async (tx) => {
      await this.access(tx, groupId, actorId, false);
      return tx.$queryRaw<
        CategoryRow[]
      >`SELECT id, name, created_at, updated_at FROM group_member_categories WHERE group_id = ${groupId}::uuid AND deleted_at IS NULL ORDER BY name, id`;
    });
  }

  normalizeName(name: string) {
    const normalized = name.trim();
    if (!normalized || [...normalized].length > 40) throw invalid();
    return normalized;
  }

  async assertCanCreate(actorId: string, groupId: string) {
    await this.access(this.db, groupId, actorId, true);
  }

  async create(
    actorId: string,
    groupId: string,
    name: string,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    const normalized = this.normalizeName(name);
    await this.assertCanCreate(actorId, groupId);
    const draft = retryDraft
      ? undefined
      : { kind: 'CATEGORY_EDIT' as const, targetId: groupId, snapshot: { name: normalized } };
    try {
      await this.safety.assertTextAllowed(actorId, 3, normalized, draft);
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
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      await this.access(tx, groupId, actorId, true);
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='CATEGORY_EDIT' AND target_id=${groupId}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(ErrorCode.CONFLICT, '修改稿已变化', HttpStatus.CONFLICT);
      }
      const existing = await tx.$queryRaw<
        CategoryRow[]
      >`SELECT id, name, created_at, updated_at FROM group_member_categories WHERE group_id = ${groupId}::uuid AND name = ${normalized} AND deleted_at IS NULL`;
      if (existing.length) return existing[0];
      const [row] = await tx.$queryRaw<
        CategoryRow[]
      >`INSERT INTO group_member_categories (group_id, name, created_by) VALUES (${groupId}::uuid, ${normalized}, ${actorId}::uuid) RETURNING id, name, created_at, updated_at`;
      await this.event(tx, groupId, actorId, row.id, 'GROUP_MEMBER_CATEGORY_CREATED', requestId);
      return row;
    });
  }

  private async categoryDraft(actorId: string, groupId: string, draftId: string) {
    const draft = await this.drafts.detail(actorId, draftId);
    const snapshot = draft.snapshot as { name?: unknown };
    if (
      draft.kind !== 'CATEGORY_EDIT' ||
      draft.targetId !== groupId ||
      !snapshot ||
      typeof snapshot.name !== 'string' ||
      Object.keys(snapshot).length !== 1
    )
      throw hidden();
    return { draft, name: this.normalizeName(snapshot.name) };
  }

  async updateCreateDraft(actorId: string, groupId: string, draftId: string, name: string) {
    await this.categoryDraft(actorId, groupId, draftId);
    await this.assertCanCreate(actorId, groupId);
    await this.drafts.replaceCategoryEdit(actorId, draftId, groupId, {
      name: this.normalizeName(name),
    });
    return { id: draftId };
  }

  async retryCreateDraft(actorId: string, groupId: string, draftId: string, requestId: string) {
    const { draft, name } = await this.categoryDraft(actorId, groupId, draftId);
    return this.create(actorId, groupId, name, requestId, draft);
  }

  async assign(
    actorId: string,
    groupId: string,
    categoryId: string,
    userId: string,
    requestId: string,
    assign: boolean,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      await this.access(tx, groupId, actorId, true);
      const categories = await tx.$queryRaw<
        CategoryRow[]
      >`SELECT id, name, created_at, updated_at FROM group_member_categories WHERE id = ${categoryId}::uuid AND group_id = ${groupId}::uuid AND deleted_at IS NULL`;
      if (!categories.length) throw hidden();
      const members = await tx.$queryRaw<
        MemberRow[]
      >`SELECT id, role, status FROM group_members WHERE group_id = ${groupId}::uuid AND user_id = ${userId}::uuid`;
      if (!members.length || members[0].status !== GroupMemberStatus.ACTIVE) throw hidden();
      const memberId = members[0].id;
      const existing = await tx.$queryRaw<
        { member_id: string }[]
      >`SELECT member_id FROM group_member_category_assignments WHERE category_id = ${categoryId}::uuid AND member_id = ${memberId}::uuid`;
      if (assign && !existing.length) {
        await tx.$executeRaw`INSERT INTO group_member_category_assignments (category_id, member_id, assigned_by) VALUES (${categoryId}::uuid, ${memberId}::uuid, ${actorId}::uuid)`;
        await this.event(
          tx,
          groupId,
          actorId,
          categoryId,
          'GROUP_MEMBER_CATEGORY_ASSIGNED',
          requestId,
          userId,
        );
      } else if (!assign && existing.length) {
        await tx.$executeRaw`DELETE FROM group_member_category_assignments WHERE category_id = ${categoryId}::uuid AND member_id = ${memberId}::uuid`;
        await this.event(
          tx,
          groupId,
          actorId,
          categoryId,
          'GROUP_MEMBER_CATEGORY_UNASSIGNED',
          requestId,
          userId,
        );
      }
      return { categoryId, userId, assigned: assign };
    });
  }

  async remove(actorId: string, groupId: string, categoryId: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      await this.access(tx, groupId, actorId, true);
      const rows = await tx.$queryRaw<
        CategoryRow[]
      >`SELECT id, name, created_at, updated_at FROM group_member_categories WHERE id = ${categoryId}::uuid AND group_id = ${groupId}::uuid AND deleted_at IS NULL`;
      if (!rows.length) return { categoryId, deleted: true };
      await tx.$executeRaw`DELETE FROM group_member_category_assignments WHERE category_id = ${categoryId}::uuid`;
      await tx.$executeRaw`UPDATE group_member_categories SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ${categoryId}::uuid`;
      await this.event(
        tx,
        groupId,
        actorId,
        categoryId,
        'GROUP_MEMBER_CATEGORY_DELETED',
        requestId,
      );
      return { categoryId, deleted: true };
    });
  }
}
