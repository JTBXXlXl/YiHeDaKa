import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import {
  GroupApplicationStatus,
  GroupJoinPolicy,
  GroupManagementAction,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  GroupVisibility,
  UploadCategory,
  Prisma,
} from '@prisma/client';
import { lockUserIdentities, requireActiveIdentity } from '../../common/db/lock-user-identities';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import type {
  CreateGroupDto,
  GroupMemberSearchQueryDto,
  GroupPageDto,
  GroupSearchQueryDto,
  UpdateGroupDto,
} from './group.dto';

const notFound = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const inviteRequired = () =>
  new AppException(
    ErrorCode.GROUP_INVITE_REQUIRED,
    '私有圈子需通过邀请加入',
    HttpStatus.FORBIDDEN,
  );
const conflict = () => new AppException(ErrorCode.CONFLICT, '状态冲突', HttpStatus.CONFLICT);
const invalidTags = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '标签无效', HttpStatus.BAD_REQUEST);
const DAY = 86_400_000;

@Injectable()
export class GroupService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly avatars: AvatarUrlPresenter,
    private readonly safety: ContentSafetyService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private visibleCoverId(fileId: string | null, viewerIsOwner: boolean, coverUrl: string | null) {
    return this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live' ||
      viewerIsOwner ||
      coverUrl
      ? fileId
      : null;
  }

  private async event(
    tx: Prisma.TransactionClient,
    groupId: string,
    type: string,
    actorId: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.outbox.enqueue(
      {
        aggregateType: 'Group',
        aggregateId: groupId,
        eventType: type,
        version: 1,
        requestId,
        payload: { actorId, ...payload },
      },
      tx,
    );
  }

  private async lock(tx: Prisma.TransactionClient, groupId: string, userId: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${groupId}), hashtext(${userId}))::text`;
  }

  async restoreExpired(id: string, requesterId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${id}::uuid FOR UPDATE`;
      const group = await tx.group.findUnique({ where: { id } });
      if (!group || group.status !== GroupStatus.ACTIVE) return;
      const requester = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: id, userId: requesterId } },
      });
      if (
        !requester ||
        (requester.status !== GroupMemberStatus.ACTIVE &&
          !(
            requester.status === GroupMemberStatus.DISABLED &&
            requester.disabledUntil &&
            requester.disabledUntil <= new Date()
          ))
      )
        return;
      const expired = await tx.groupMember.findMany({
        where: {
          groupId: id,
          status: GroupMemberStatus.DISABLED,
          disabledUntil: { lte: new Date() },
        },
      });
      if (!expired.length) return;
      const users = await lockUserIdentities(tx, [
        requesterId,
        ...expired.map((member) => member.userId),
      ]);
      // A stale authenticated request must not reactivate a deleted user's membership.
      const activeUserIds = new Set(
        users.filter((user) => user.status === 'ACTIVE').map((user) => user.id.toLowerCase()),
      );
      if (!activeUserIds.has(requesterId.toLowerCase())) return;
      for (const member of expired) {
        if (!activeUserIds.has(member.userId.toLowerCase())) continue;
        const updated = await tx.groupMember.updateMany({
          where: { id: member.id, status: GroupMemberStatus.DISABLED },
          data: { status: GroupMemberStatus.ACTIVE, disabledUntil: null },
        });
        if (updated.count !== 1) continue;
        const requestId = `req_${randomUUID()}`;
        await tx.groupManagementLog.create({
          data: {
            groupId: id,
            actorId: null,
            targetUserId: member.userId,
            action: GroupManagementAction.MEMBER_AUTO_ENABLED,
            beforeState: { status: GroupMemberStatus.DISABLED },
            afterState: { status: GroupMemberStatus.ACTIVE },
            requestId,
          },
        });
        await this.audit.write(
          {
            action: 'GROUP_MEMBER_AUTO_ENABLE',
            targetType: 'Group',
            targetId: id,
            requestId,
            metadata: { targetUserId: member.userId },
          },
          tx,
        );
        await this.event(tx, id, 'Group.MemberAutoEnabled', 'SYSTEM', requestId, {
          targetUserId: member.userId,
        });
      }
    });
  }

  private cleanName(name: string) {
    const value = name.trim();
    if ([...value].length < 2 || [...value].length > 60)
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        '群组名称长度无效',
        HttpStatus.BAD_REQUEST,
      );
    return value;
  }

  private tags(tags: string[] | undefined) {
    const values = (tags ?? []).map((tag) => tag.trim());
    if (values.length > 5 || values.some((tag) => !tag || [...tag].length > 12))
      throw invalidTags();
    return values;
  }

  private async bindCover(tx: Prisma.TransactionClient, fileId: string, ownerId: string) {
    const file = await tx.file.findUnique({
      where: { id: fileId },
      include: { uploadSession: true },
    });
    if (
      !file ||
      file.ownerId !== ownerId ||
      file.activityId ||
      file.category !== UploadCategory.IMAGE ||
      file.status !== 'UPLOADED' ||
      file.uploadSession.status !== 'UPLOADED' ||
      file.auditStatus === 'REJECTED' ||
      (this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live' &&
        file.sizeBytes > 10n * 1024n * 1024n)
    )
      throw notFound();
    await tx.file.update({ where: { id: fileId }, data: { status: 'BOUND' } });
  }

  async create(
    userId: string,
    body: CreateGroupDto,
    requestId: string,
    idempotencyKey: string | undefined,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!idempotencyKey || !/^[A-Za-z0-9._-]{8,80}$/.test(idempotencyKey))
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Idempotency-Key 无效',
        HttpStatus.BAD_REQUEST,
      );
    const normalized = {
      name: this.cleanName(body.name),
      description: body.description?.trim() || null,
      visibility: body.visibility ?? GroupVisibility.PRIVATE,
      joinPolicy: body.joinPolicy ?? GroupJoinPolicy.APPROVAL,
      showMemberList: body.showMemberList ?? false,
      coverFileId: body.coverFileId ?? null,
      tags: this.tags(body.tags),
    };
    const draft = retryDraft
      ? undefined
      : {
          kind: 'GROUP_EDIT' as const,
          requestKey: createHash('sha256').update(`GROUP_CREATE:${idempotencyKey}`).digest('hex'),
          snapshot: normalized,
        };
    try {
      await this.safety.assertTextAllowed(userId, 3, normalized.name, draft);
      if (normalized.description)
        await this.safety.assertTextAllowed(userId, 3, normalized.description, draft);
      for (const tag of normalized.tags) await this.safety.assertTextAllowed(userId, 3, tag, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const stillAvailable = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: stillAvailable ? retryDraft.id : null,
        draftSaved: stillAvailable,
      });
    }
    const creationHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, userId, idempotencyKey);
      const users = await lockUserIdentities(tx, [userId]);
      requireActiveIdentity(users, userId);

      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts
          WHERE id=${retryDraft.id}::uuid AND user_id=${userId}::uuid
            AND kind='GROUP_EDIT' AND target_id IS NULL
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(
            ErrorCode.CONFLICT,
            '修改稿已变化或过期，请刷新后重试',
            HttpStatus.CONFLICT,
          );
      }
      const existing = await tx.group.findUnique({
        where: { ownerId_creationKey: { ownerId: userId, creationKey: idempotencyKey } },
      });
      if (existing) {
        if (existing.creationHash !== creationHash) throw conflict();
        return this.get(userId, existing.id, tx);
      }
      const group = await tx.group.create({
        data: {
          ownerId: userId,
          ...normalized,
          creationKey: idempotencyKey,
          creationHash,
        },
      });
      if (body.coverFileId) await this.bindCover(tx, body.coverFileId, userId);
      await tx.groupMember.create({ data: { groupId: group.id, userId, role: GroupRole.OWNER } });
      await this.audit.write(
        {
          actorId: userId,
          action: 'GROUP_CREATE',
          targetType: 'Group',
          targetId: group.id,
          requestId,
        },
        tx,
      );
      await this.event(tx, group.id, 'Group.Created', userId, requestId);
      return this.get(userId, group.id, tx);
    });
  }

  async get(
    userId: string,
    id: string,
    client: Prisma.TransactionClient | PrismaService = this.db,
  ) {
    if (client === this.db) await this.restoreExpired(id, userId);
    const group = await client.group.findUnique({
      where: { id },
      include: { owner: { select: { nickname: true, avatarUrl: true } } },
    });
    if (!group || group.status !== GroupStatus.ACTIVE) throw notFound();
    const member = await client.groupMember.findUnique({
      where: { groupId_userId: { groupId: id, userId } },
    });
    const active = member?.status === GroupMemberStatus.ACTIVE;
    if (member && !active) throw notFound();
    if (!active && group.visibility !== GroupVisibility.DISCOVERABLE) throw inviteRequired();
    const pending = !active
      ? await client.groupApplication.findFirst({
          where: {
            groupId: id,
            userId,
            status: GroupApplicationStatus.PENDING,
            expiresAt: { gt: new Date() },
          },
          select: { id: true, status: true },
        })
      : null;
    const memberCount = await client.groupMember.count({
      where: { groupId: id, status: GroupMemberStatus.ACTIVE },
    });
    const ownerAvatarUrl = await this.avatars.present(group.owner.avatarUrl);
    const publicCoverUrl = !active ? await this.avatars.present(group.coverFileId) : null;
    if (!active)
      return {
        id: group.id,
        name: group.name,
        description: group.description,
        coverFileId: this.visibleCoverId(group.coverFileId, false, publicCoverUrl),
        coverUrl: publicCoverUrl,
        tags: group.tags,
        joinPolicy: group.joinPolicy,
        ownerNickname: group.owner.nickname,
        ownerAvatarUrl,
        applicationStatus: pending?.status ?? null,
        applicationId: pending?.id ?? null,
        visibility: group.visibility,
        memberCount,
      };
    const memberCoverUrl =
      group.ownerId === userId ? null : await this.avatars.present(group.coverFileId);
    return {
      id: group.id,
      name: group.name,
      description: group.description,
      coverFileId: this.visibleCoverId(group.coverFileId, group.ownerId === userId, memberCoverUrl),
      tags: group.tags,
      ownerNickname: group.owner.nickname,
      ownerAvatarUrl,
      visibility: group.visibility,
      joinPolicy: group.joinPolicy,
      showMemberList: group.showMemberList,
      status: group.status,
      ownerId: group.ownerId,
      myRole: member.role,
      memberCount,
    };
  }

  async search(userId: string | null, page: GroupSearchQueryDto) {
    const viewerId = userId ?? '00000000-0000-0000-0000-000000000000';
    const where: Prisma.GroupWhereInput = {
      status: GroupStatus.ACTIVE,
      visibility: GroupVisibility.DISCOVERABLE,
      ...(page.q?.trim() ? { name: { contains: page.q.trim(), mode: 'insensitive' } } : {}),
    };
    const [total, rows] = await this.db.$transaction([
      this.db.group.count({ where }),
      this.db.group.findMany({
        where,
        include: {
          owner: { select: { nickname: true, avatarUrl: true } },
          _count: { select: { members: { where: { status: GroupMemberStatus.ACTIVE } } } },
          members: {
            where: { userId: viewerId, status: GroupMemberStatus.ACTIVE },
            select: { role: true },
          },
          applications: {
            where: {
              userId: viewerId,
              status: GroupApplicationStatus.PENDING,
              expiresAt: { gt: new Date() },
            },
            select: { id: true, status: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const ownerAvatars = await this.avatars.presentMany(rows.map((row) => row.owner.avatarUrl));
    const coverUrls = await this.avatars.presentMany(rows.map((row) => row.coverFileId));
    return {
      items: rows.map((row, index) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        tags: row.tags,
        coverFileId: this.visibleCoverId(row.coverFileId, row.ownerId === userId, coverUrls[index]),
        coverUrl: coverUrls[index] ?? null,
        visibility: row.visibility,
        joinPolicy: row.joinPolicy,
        memberCount: row._count.members,
        ownerNickname: row.owner.nickname,
        ownerAvatarUrl: ownerAvatars[index] ?? null,
        myRole: row.members[0]?.role ?? null,
        applicationStatus: row.applications[0]?.status ?? null,
        applicationId: userId ? (row.applications[0]?.id ?? null) : null,
      })),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async mine(userId: string, page: GroupPageDto) {
    const where: Prisma.GroupWhereInput = {
      status: GroupStatus.ACTIVE,
      OR: [
        { members: { some: { userId, status: GroupMemberStatus.ACTIVE } } },
        {
          applications: {
            some: { userId, status: GroupApplicationStatus.PENDING, expiresAt: { gt: new Date() } },
          },
        },
      ],
    };
    const [total, rows] = await this.db.$transaction([
      this.db.group.count({ where }),
      this.db.group.findMany({
        where,
        include: {
          owner: { select: { nickname: true, avatarUrl: true } },
          _count: { select: { members: { where: { status: GroupMemberStatus.ACTIVE } } } },
          members: { where: { userId, status: GroupMemberStatus.ACTIVE }, select: { role: true } },
          applications: {
            where: {
              userId,
              status: GroupApplicationStatus.PENDING,
              expiresAt: { gt: new Date() },
            },
            select: { id: true, status: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const ownerAvatars = await this.avatars.presentMany(rows.map((row) => row.owner.avatarUrl));
    const coverUrls = await this.avatars.presentMany(rows.map((row) => row.coverFileId));
    return {
      items: rows.map((row, index) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        tags: row.tags,
        coverFileId: this.visibleCoverId(row.coverFileId, row.ownerId === userId, coverUrls[index]),
        visibility: row.visibility,
        joinPolicy: row.joinPolicy,
        memberCount: row._count.members,
        ownerNickname: row.owner.nickname,
        ownerAvatarUrl: ownerAvatars[index] ?? null,
        myRole: row.members[0]?.role ?? null,
        applicationStatus: row.applications[0]?.status ?? null,
        applicationId: row.applications[0]?.id ?? null,
      })),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async assertCanEdit(userId: string, id: string): Promise<void> {
    await this.restoreExpired(id, userId);
    const [current, actor] = await Promise.all([
      this.db.group.findUnique({ where: { id }, select: { status: true } }),
      this.db.groupMember.findUnique({
        where: { groupId_userId: { groupId: id, userId } },
        select: { status: true, role: true },
      }),
    ]);
    if (
      !current ||
      current.status !== GroupStatus.ACTIVE ||
      actor?.status !== GroupMemberStatus.ACTIVE
    )
      throw notFound();
    if (actor.role !== GroupRole.OWNER && actor.role !== GroupRole.ADMIN) throw forbidden();
  }

  async update(
    userId: string,
    id: string,
    body: UpdateGroupDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.assertCanEdit(userId, id);
    const draft = retryDraft
      ? undefined
      : { kind: 'GROUP_EDIT' as const, targetId: id, snapshot: body };
    try {
      if (body.name !== undefined) await this.safety.assertTextAllowed(userId, 3, body.name, draft);
      if (body.description) await this.safety.assertTextAllowed(userId, 3, body.description, draft);
      for (const tag of body.tags ?? []) await this.safety.assertTextAllowed(userId, 3, tag, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const stillAvailable = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: stillAvailable ? retryDraft.id : null,
        draftSaved: stillAvailable,
      });
    }
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${id}::uuid FOR UPDATE`;
      const group = await tx.group.findUnique({ where: { id } });
      const member = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: id, userId } },
      });
      if (
        !group ||
        group.status !== GroupStatus.ACTIVE ||
        member?.status !== GroupMemberStatus.ACTIVE
      )
        throw notFound();
      if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
      const desired = {
        name: body.name === undefined ? group.name : this.cleanName(body.name),
        description:
          body.description === undefined ? group.description : body.description.trim() || null,
        visibility: body.visibility ?? group.visibility,
        joinPolicy: body.joinPolicy ?? group.joinPolicy,
        showMemberList: body.showMemberList ?? group.showMemberList,
        coverFileId: body.coverFileId === undefined ? group.coverFileId : body.coverFileId,
        tags: body.tags === undefined ? group.tags : this.tags(body.tags),
      };
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts
          WHERE id=${retryDraft.id}::uuid AND user_id=${userId}::uuid
            AND kind='GROUP_EDIT' AND target_id=${id}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(
            ErrorCode.CONFLICT,
            '修改稿已变化或过期，请刷新后重试',
            HttpStatus.CONFLICT,
          );
      }
      if (
        desired.name === group.name &&
        desired.description === group.description &&
        desired.visibility === group.visibility &&
        desired.joinPolicy === group.joinPolicy &&
        desired.showMemberList === group.showMemberList &&
        desired.coverFileId === group.coverFileId &&
        JSON.stringify(desired.tags) === JSON.stringify(group.tags)
      )
        return this.get(userId, id, tx);
      if (desired.coverFileId && desired.coverFileId !== group.coverFileId)
        await this.bindCover(tx, desired.coverFileId, userId);
      await tx.group.update({
        where: { id },
        data: desired,
      });
      if (group.coverFileId && group.coverFileId !== desired.coverFileId)
        await tx.file.updateMany({
          where: { id: group.coverFileId, status: 'BOUND' },
          data: { status: 'UPLOADED' },
        });
      await this.audit.write(
        { actorId: userId, action: 'GROUP_UPDATE', targetType: 'Group', targetId: id, requestId },
        tx,
      );
      await this.event(tx, id, 'Group.Updated', userId, requestId);
      return this.get(userId, id, tx);
    });
  }

  async members(userId: string, id: string, page: GroupMemberSearchQueryDto) {
    await this.restoreExpired(id, userId);
    const group = await this.db.group.findUnique({ where: { id } });
    const member = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId: id, userId } },
    });
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      member?.status !== GroupMemberStatus.ACTIVE
    )
      throw notFound();
    if (member.role === GroupRole.MEMBER && !group.showMemberList) throw forbidden();
    const q = page.q?.trim();
    let categoryMemberIds: string[] | undefined;
    if (page.categoryId) {
      const categories = await this.db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM group_member_categories WHERE id = ${page.categoryId}::uuid AND group_id = ${id}::uuid AND deleted_at IS NULL`;
      if (!categories.length) throw notFound();
      const assigned = await this.db.$queryRaw<
        { member_id: string }[]
      >`SELECT member_id FROM group_member_category_assignments WHERE category_id = ${page.categoryId}::uuid`;
      categoryMemberIds = assigned.map((row) => row.member_id);
    }
    const where: Prisma.GroupMemberWhereInput = {
      groupId: id,
      status: GroupMemberStatus.ACTIVE,
      ...(page.role ? { role: page.role } : {}),
      ...(q ? { user: { nickname: { contains: q, mode: 'insensitive' } } } : {}),
      ...(categoryMemberIds ? { id: { in: categoryMemberIds } } : {}),
    };
    const [total, rows] = await this.db.$transaction([
      this.db.groupMember.count({ where }),
      this.db.groupMember.findMany({
        where,
        include: { user: { select: { nickname: true, avatarUrl: true } } },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.user.avatarUrl));
    return {
      items: rows.map((row, index) => ({
        userId: row.userId,
        role: row.role,
        status: row.status,
        joinedAt: row.joinedAt,
        nickname: row.user.nickname,
        avatarUrl: avatarUrls[index] ?? null,
      })),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  async apply(userId: string, id: string, requestId: string) {
    await this.restoreExpired(id, userId);
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, id, userId);
      const group = await tx.group.findUnique({ where: { id } });
      if (!group || group.status !== GroupStatus.ACTIVE) throw notFound();
      if (group.visibility !== GroupVisibility.DISCOVERABLE) throw inviteRequired();
      const member = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: id, userId } },
      });
      if (member?.status === GroupMemberStatus.ACTIVE)
        return { status: 'ACTIVE', groupId: id, userId };
      if (member?.status === GroupMemberStatus.DISABLED) throw forbidden();
      const pending = await tx.groupApplication.findFirst({
        where: { groupId: id, userId, status: GroupApplicationStatus.PENDING },
      });
      if (pending && pending.expiresAt > new Date() && group.joinPolicy !== GroupJoinPolicy.DIRECT)
        return {
          id: pending.id,
          groupId: id,
          userId,
          status: pending.status,
          expiresAt: pending.expiresAt,
        };
      if (pending)
        await tx.groupApplication.update({
          where: { id: pending.id },
          data: { status: GroupApplicationStatus.EXPIRED },
        });
      if (group.joinPolicy === GroupJoinPolicy.DIRECT) {
        await tx.groupMember.upsert({
          where: { groupId_userId: { groupId: id, userId } },
          create: { groupId: id, userId },
          update: {
            status: GroupMemberStatus.ACTIVE,
            role: GroupRole.MEMBER,
            leftAt: null,
            joinedAt: new Date(),
          },
        });
        await this.audit.write(
          { actorId: userId, action: 'GROUP_JOIN', targetType: 'Group', targetId: id, requestId },
          tx,
        );
        await this.event(tx, id, 'Group.MemberJoined', userId, requestId, { userId });
        return { status: 'ACTIVE', groupId: id, userId };
      }
      const application = await tx.groupApplication.create({
        data: { groupId: id, userId, expiresAt: new Date(Date.now() + 7 * DAY) },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'GROUP_JOIN_REQUEST',
          targetType: 'GroupApplication',
          targetId: application.id,
          requestId,
        },
        tx,
      );
      await this.event(tx, id, 'Group.JoinRequested', userId, requestId, {
        applicationId: application.id,
        userId,
      });
      return {
        id: application.id,
        groupId: id,
        userId,
        status: application.status,
        expiresAt: application.expiresAt,
      };
    });
  }

  async joinViaInvite(tx: Prisma.TransactionClient, userId: string, id: string, requestId: string) {
    await tx.$queryRaw`SELECT id FROM groups WHERE id = ${id}::uuid FOR UPDATE`;
    const group = await tx.group.findUnique({ where: { id } });
    if (!group || group.status !== GroupStatus.ACTIVE) throw notFound();
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId: id, userId } },
    });
    if (member?.status === GroupMemberStatus.ACTIVE)
      return { status: 'ACTIVE' as const, targetId: id, changed: false };
    if (member?.status === GroupMemberStatus.DISABLED) throw forbidden();
    const pending = await tx.groupApplication.findFirst({
      where: { groupId: id, userId, status: GroupApplicationStatus.PENDING },
    });
    if (pending && pending.expiresAt > new Date() && group.joinPolicy !== GroupJoinPolicy.DIRECT)
      return {
        status: 'PENDING' as const,
        targetId: id,
        changed: false,
        applicationId: pending.id,
      };
    if (pending)
      await tx.groupApplication.update({
        where: { id: pending.id },
        data: { status: GroupApplicationStatus.EXPIRED },
      });
    if (group.joinPolicy === GroupJoinPolicy.DIRECT) {
      await tx.groupMember.upsert({
        where: { groupId_userId: { groupId: id, userId } },
        create: { groupId: id, userId },
        update: {
          role: GroupRole.MEMBER,
          status: GroupMemberStatus.ACTIVE,
          leftAt: null,
          joinedAt: new Date(),
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'GROUP_JOIN_INVITE',
          targetType: 'Group',
          targetId: id,
          requestId,
        },
        tx,
      );
      await this.event(tx, id, 'Group.MemberJoined', userId, requestId, {
        userId,
        source: 'INVITE',
      });
      return { status: 'ACTIVE' as const, targetId: id, changed: true };
    }
    const application = await tx.groupApplication.create({
      data: { groupId: id, userId, expiresAt: new Date(Date.now() + 7 * DAY) },
    });
    await this.audit.write(
      {
        actorId: userId,
        action: 'GROUP_JOIN_REQUEST_INVITE',
        targetType: 'GroupApplication',
        targetId: application.id,
        requestId,
      },
      tx,
    );
    await this.event(tx, id, 'Group.JoinRequested', userId, requestId, {
      applicationId: application.id,
      userId,
      source: 'INVITE',
    });
    return {
      status: 'PENDING' as const,
      targetId: id,
      changed: true,
      applicationId: application.id,
    };
  }

  async applications(userId: string, id: string, page: GroupPageDto) {
    await this.restoreExpired(id, userId);
    await this.requireManager(userId, id);
    const where = {
      groupId: id,
      status: GroupApplicationStatus.PENDING,
      expiresAt: { gt: new Date() },
    };
    const [total, rows] = await this.db.$transaction([
      this.db.groupApplication.count({ where }),
      this.db.groupApplication.findMany({
        where,
        include: { user: { select: { nickname: true, avatarUrl: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.user.avatarUrl));
    return {
      items: rows.map((row, index) => ({
        id: row.id,
        groupId: row.groupId,
        userId: row.userId,
        status: row.status,
        expiresAt: row.expiresAt,
        nickname: row.user.nickname,
        avatarUrl: avatarUrls[index] ?? null,
      })),
      page: page.page,
      pageSize: page.pageSize,
      total,
    };
  }

  private async requireManager(
    userId: string,
    id: string,
    tx: Prisma.TransactionClient | PrismaService = this.db,
  ) {
    const group = await tx.group.findUnique({ where: { id } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId: id, userId } },
    });
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      member?.status !== GroupMemberStatus.ACTIVE
    )
      throw notFound();
    if (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN) throw forbidden();
  }

  async review(
    actorId: string,
    id: string,
    applicationId: string,
    approve: boolean,
    requestId: string,
  ) {
    await this.restoreExpired(id, actorId);
    const result = await this.db.$transaction(async (tx) => {
      await this.requireManager(actorId, id, tx);
      const application = await tx.groupApplication.findUnique({ where: { id: applicationId } });
      if (!application || application.groupId !== id) throw notFound();
      if (application.userId === actorId) throw forbidden();
      if (application.status !== GroupApplicationStatus.PENDING) throw conflict();
      const nextStatus =
        application.expiresAt <= new Date()
          ? GroupApplicationStatus.EXPIRED
          : approve
            ? GroupApplicationStatus.APPROVED
            : GroupApplicationStatus.REJECTED;
      const claim = await tx.groupApplication.updateMany({
        where: { id: applicationId, status: GroupApplicationStatus.PENDING },
        data: { status: nextStatus, reviewedBy: actorId, reviewedAt: new Date() },
      });
      if (claim.count !== 1) throw conflict();
      if (nextStatus === GroupApplicationStatus.EXPIRED)
        return {
          id: applicationId,
          groupId: id,
          userId: application.userId,
          status: nextStatus,
          expiresAt: application.expiresAt,
        };
      if (approve) {
        await this.lock(tx, id, application.userId);
        const existing = await tx.groupMember.findUnique({
          where: { groupId_userId: { groupId: id, userId: application.userId } },
        });
        if (
          existing?.status === GroupMemberStatus.DISABLED ||
          existing?.role === GroupRole.OWNER ||
          existing?.role === GroupRole.ADMIN
        )
          throw conflict();
        await tx.groupMember.upsert({
          where: { groupId_userId: { groupId: id, userId: application.userId } },
          create: { groupId: id, userId: application.userId },
          update: {
            status: GroupMemberStatus.ACTIVE,
            role: GroupRole.MEMBER,
            leftAt: null,
            joinedAt: new Date(),
          },
        });
      }
      await this.audit.write(
        {
          actorId,
          action: approve ? 'GROUP_JOIN_APPROVE' : 'GROUP_JOIN_REJECT',
          targetType: 'GroupApplication',
          targetId: applicationId,
          requestId,
        },
        tx,
      );
      await this.event(
        tx,
        id,
        approve ? 'Group.JoinApproved' : 'Group.JoinRejected',
        actorId,
        requestId,
        { applicationId, userId: application.userId },
      );
      return {
        id: applicationId,
        groupId: id,
        userId: application.userId,
        status: nextStatus,
        expiresAt: application.expiresAt,
      };
    });
    if (result.status === GroupApplicationStatus.EXPIRED) throw conflict();
    return result;
  }

  async withdraw(userId: string, id: string, applicationId: string, requestId: string) {
    await this.restoreExpired(id, userId);
    return this.db.$transaction(async (tx) => {
      const application = await tx.groupApplication.findUnique({ where: { id: applicationId } });
      if (!application || application.groupId !== id || application.userId !== userId)
        throw notFound();
      const claim = await tx.groupApplication.updateMany({
        where: { id: applicationId, status: GroupApplicationStatus.PENDING },
        data: { status: GroupApplicationStatus.WITHDRAWN },
      });
      if (claim.count !== 1) throw conflict();
      await this.audit.write(
        {
          actorId: userId,
          action: 'GROUP_JOIN_WITHDRAW',
          targetType: 'GroupApplication',
          targetId: applicationId,
          requestId,
        },
        tx,
      );
      await this.event(tx, id, 'Group.JoinWithdrawn', userId, requestId, { applicationId });
      return { id: applicationId, status: GroupApplicationStatus.WITHDRAWN };
    });
  }
}
