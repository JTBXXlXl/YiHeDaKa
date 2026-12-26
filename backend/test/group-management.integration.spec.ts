import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { GroupJoinPolicy, GroupVisibility, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import { GroupService } from '../src/modules/group/group.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupMemberCapabilityService } from '../src/modules/group/group-member-capability.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { PhoneUnbindPolicyService } from '../src/modules/phone-binding/phone-unbind-policy.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M2-BE-02 group management against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const lifecycle = new ActivityGroupLifecycleService(audit, outbox);
  const safety = { assertTextAllowed: () => Promise.resolve() } as unknown as ContentSafetyService;
  const management = new GroupManagementService(client, groups, audit, outbox, lifecycle, safety);
  const capabilities = new GroupMemberCapabilityService(client, audit, outbox);
  const users: string[] = [];
  const groupIds: string[] = [];

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `management-${id}` } });
    return id;
  }

  async function fixture() {
    const owner = await user();
    const member = await user();
    const other = await user();
    const group = await groups.create(
      owner,
      {
        name: '管理验收群',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req_create_${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupIds.push(group.id);
    await groups.apply(member, group.id, `req_join_${randomUUID()}`);
    await groups.apply(other, group.id, `req_join_${randomUUID()}`);
    return { owner, member, other, groupId: group.id };
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id IN (SELECT id FROM group_members WHERE group_id = ANY(${groupIds}::uuid[]))`;
    const eventIds = (
      await db.outboxEvent.findMany({
        where: { aggregateId: { in: groupIds } },
        select: { id: true },
      })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: groupIds } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.auditLog.deleteMany({ where: { targetType: 'Group', targetId: { in: groupIds } } });
    await db.groupManagementLog.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('enforces role matrix, admin cap path, removal and leave idempotency', async () => {
    const { owner, member, other, groupId } = await fixture();
    await expect(
      management.setAdmin(member, groupId, other, true, 'req_denied'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await management.setAdmin(owner, groupId, member, true, 'req_grant')).role).toBe(
      'ADMIN',
    );
    await management.setAdmin(owner, groupId, member, true, 'req_grant_retry');
    expect(await db.groupManagementLog.count({ where: { groupId, action: 'ADMIN_GRANTED' } })).toBe(
      1,
    );
    expect(await new PhoneUnbindPolicyService(management).blockingReasons(member)).toContain(
      'GROUP_OWNER_OR_ADMIN',
    );
    await expect(
      management.remove(member, groupId, owner, 'req_remove_owner'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      management.remove(member, groupId, member, 'req_remove_admin'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      management.disable(member, groupId, owner, 'req_disable_owner', '无权'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(
      (await management.remove(member, groupId, other, 'req_remove_member', '不再参与'))
        .memberStatus,
    ).toBe('REMOVED');
    await management.remove(member, groupId, other, 'req_remove_retry');
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'MEMBER_REMOVED' } }),
    ).toBe(1);
    await expect(groups.members(other, groupId, { page: 1, pageSize: 20 })).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(management.logs(other, groupId, { page: 1, pageSize: 20 })).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect((await management.leave(member, groupId, 'req_admin_leave')).memberStatus).toBe('LEFT');
    await management.leave(member, groupId, 'req_admin_leave_retry');
    expect(await db.groupManagementLog.count({ where: { groupId, action: 'MEMBER_LEFT' } })).toBe(
      1,
    );
    expect(await new PhoneUnbindPolicyService(management).blockingReasons(member)).toEqual([]);
    await expect(management.leave(owner, groupId, 'req_owner_leave')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('enforces delegated member management and revokes grants on exit', async () => {
    const { owner, member, other, groupId } = await fixture();
    await expect(
      management.remove(member, groupId, other, 'req_no_capability'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await capabilities.set(owner, groupId, member, 'MANAGE_MEMBERS', true, 'req_capability_grant');
    expect(
      (await management.remove(member, groupId, other, 'req_delegated_remove')).memberStatus,
    ).toBe('REMOVED');
    await management.leave(member, groupId, 'req_delegate_leave');
    const row = await db.groupMember.findUniqueOrThrow({
      where: { groupId_userId: { groupId, userId: member } },
    });
    const grants = await db.$queryRaw<
      { capability: string }[]
    >`SELECT capability FROM group_member_capability_grants WHERE member_id = ${row.id}::uuid`;
    expect(grants).toHaveLength(0);
  });

  it('disables with reason and expiry, then restores on an authorized read', async () => {
    const { owner, member, groupId } = await fixture();
    const until = new Date(Date.now() + 60_000).toISOString();
    await expect(
      management.disable(
        owner,
        groupId,
        member,
        'req_bad_until',
        '暂停',
        new Date(Date.now() - 60_000).toISOString(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      (await management.disable(owner, groupId, member, 'req_disable', '暂停参与', until))
        .memberStatus,
    ).toBe('DISABLED');
    await expect(groups.members(member, groupId, { page: 1, pageSize: 20 })).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(
      management.setAdmin(owner, groupId, member, true, 'req_bad_grant'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { disabledUntil: new Date(Date.now() - 1_000) },
    });
    await groups.get(owner, groupId);
    expect(
      (
        await db.groupMember.findUniqueOrThrow({
          where: { groupId_userId: { groupId, userId: member } },
        })
      ).status,
    ).toBe('ACTIVE');
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'MEMBER_AUTO_ENABLED' } }),
    ).toBe(1);
    expect(await management.roleBlockers(owner)).toContain('GROUP_OWNER_OR_ADMIN');
  });

  it('transfers atomically and dissolves without deleting historical membership or logs', async () => {
    const { owner, member, other, groupId } = await fixture();
    await expect(
      management.transfer(other, groupId, owner, true, 'req_fake_retry'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      management.transfer(owner, groupId, member, false, 'req_no_confirm'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await management.transfer(owner, groupId, member, true, 'req_transfer');
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).ownerId).toBe(member);
    expect(
      await db.groupMember.count({ where: { groupId, role: 'OWNER', status: 'ACTIVE' } }),
    ).toBe(1);
    expect(
      (
        await db.groupMember.findUniqueOrThrow({
          where: { groupId_userId: { groupId, userId: owner } },
        })
      ).role,
    ).toBe('MEMBER');
    await management.transfer(owner, groupId, member, true, 'req_transfer_retry');
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'OWNER_TRANSFERRED' } }),
    ).toBe(1);
    await expect(
      management.dissolve(owner, groupId, true, 'req_bad_dissolve'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await management.dissolve(member, groupId, true, 'req_dissolve')).groupStatus).toBe(
      'DISSOLVED',
    );
    await management.dissolve(member, groupId, true, 'req_dissolve_retry');
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'GROUP_DISSOLVED' } }),
    ).toBe(1);
    expect(await db.groupMember.count({ where: { groupId } })).toBe(3);
    expect(
      (await management.logs(member, groupId, { page: 1, pageSize: 20 })).total,
    ).toBeGreaterThan(0);
    await expect(groups.apply(other, groupId, 'req_after_dissolve')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('rolls back transfer and dissolve when Outbox write fails', async () => {
    const { owner, member, groupId } = await fixture();
    const failingOutbox = {
      enqueue: () => Promise.reject(new Error('outbox unavailable')),
    } as unknown as OutboxService;
    const failing = new GroupManagementService(
      client,
      groups,
      audit,
      failingOutbox,
      new ActivityGroupLifecycleService(audit, failingOutbox),
      safety,
    );
    await expect(
      failing.transfer(owner, groupId, member, true, 'req_failed_transfer'),
    ).rejects.toThrow('outbox unavailable');
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).ownerId).toBe(owner);
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'OWNER_TRANSFERRED' } }),
    ).toBe(0);
    expect(
      await db.groupMember.count({ where: { groupId, role: 'OWNER', status: 'ACTIVE' } }),
    ).toBe(1);
    await expect(failing.dissolve(owner, groupId, true, 'req_failed_dissolve')).rejects.toThrow(
      'outbox unavailable',
    );
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).status).toBe('ACTIVE');
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'GROUP_DISSOLVED' } }),
    ).toBe(0);
  });

  it('allows the sole ADMIN to leave while OWNER must still transfer (B2-25)', async () => {
    const { owner, member, other, groupId } = await fixture();
    expect((await management.setAdmin(owner, groupId, member, true, 'req_sole_admin')).role).toBe(
      'ADMIN',
    );
    expect(
      await db.groupMember.count({ where: { groupId, role: 'ADMIN', status: 'ACTIVE' } }),
    ).toBe(1);
    expect((await management.leave(member, groupId, 'req_sole_admin_leave')).memberStatus).toBe(
      'LEFT',
    );
    expect(
      await db.groupMember.count({ where: { groupId, role: 'ADMIN', status: 'ACTIVE' } }),
    ).toBe(0);
    expect(
      await db.groupMember.count({ where: { groupId, role: 'OWNER', status: 'ACTIVE' } }),
    ).toBe(1);
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).ownerId).toBe(owner);
    expect(await db.groupManagementLog.count({ where: { groupId, action: 'MEMBER_LEFT' } })).toBe(
      1,
    );
    await expect(management.leave(owner, groupId, 'req_owner_still_blocked')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await groups.get(other, groupId)).myRole).toBe('MEMBER');
  });

  it('enforces the ten-admin limit under concurrent grants', async () => {
    const { owner, groupId } = await fixture();
    const candidates = await Promise.all(Array.from({ length: 11 }, () => user()));
    await db.groupMember.createMany({ data: candidates.map((userId) => ({ groupId, userId })) });
    const results = await Promise.allSettled(
      candidates.map((userId, i) =>
        management.setAdmin(owner, groupId, userId, true, `req_admin_cap_${i}`),
      ),
    );
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(10);
    expect(results.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(
      await db.groupMember.count({ where: { groupId, role: 'ADMIN', status: 'ACTIVE' } }),
    ).toBe(10);
  });

  it('registers every Group management v1 event for the worker', async () => {
    const registry = new EventHandlerRegistry();
    for (const eventType of [
      'Group.MemberRemoved',
      'Group.AdminGranted',
      'Group.AdminRevoked',
      'Group.MemberDisabled',
      'Group.MemberEnabled',
      'Group.MemberAutoEnabled',
      'Group.MemberLeft',
      'Group.OwnerTransferred',
      'Group.Dissolved',
    ]) {
      await expect(
        registry.dispatch(
          {
            eventId: randomUUID(),
            aggregateType: 'Group',
            aggregateId: randomUUID(),
            eventType,
            version: 1,
            payload: {},
            requestId: 'req_group_management_event',
            occurredAt: new Date().toISOString(),
          },
          db as never,
        ),
      ).resolves.toBeUndefined();
    }
  });
});
