import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { GroupJoinPolicy, GroupVisibility, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';

describe('M2-BE-01 groups against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const service = new GroupService(
    client,
    new AuditService(client),
    new OutboxService(client),
    avatars,
    allowContentSafety,
  );
  const users: string[] = [];
  const groups: string[] = [];

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `group-test-${id}` } });
    return id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    const eventIds = (
      await db.outboxEvent.findMany({
        where: { aggregateId: { in: groups } },
        select: { id: true },
      })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: groups } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groups } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groups } } });
    await db.group.deleteMany({ where: { id: { in: groups } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('creates owner atomically and hides private group from strangers', async () => {
    const owner = await user();
    const stranger = await user();
    const group = await service.create(
      owner,
      { name: '  学习群  ' },
      'req_group_create',
      'group-create-private',
    );
    groups.push(group.id);
    expect(group.name).toBe('学习群');
    const retry = await service.create(
      owner,
      { name: '学习群' },
      'req_group_retry',
      'group-create-private',
    );
    expect(retry.id).toBe(group.id);
    await expect(
      service.create(owner, { name: '其他群' }, 'req_group_bad_retry', 'group-create-private'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await db.groupMember.count({ where: { groupId: group.id, role: 'OWNER' } })).toBe(1);
    await Promise.all([
      service.update(owner, group.id, { description: '每日学习' }, 'req_update_1'),
      service.update(owner, group.id, { description: '每日学习' }, 'req_update_2'),
    ]);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: group.id, eventType: 'Group.Updated' } }),
    ).toBe(1);
    await expect(service.get(stranger, group.id)).rejects.toMatchObject({
      status: 403,
      code: 'GROUP_INVITE_REQUIRED',
    });
    await expect(service.apply(stranger, group.id, 'req_private_apply')).rejects.toMatchObject({
      status: 403,
      code: 'GROUP_INVITE_REQUIRED',
    });
    await expect(service.get(stranger, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(
      await db.outboxEvent.count({ where: { aggregateId: group.id, eventType: 'Group.Created' } }),
    ).toBe(1);
  });

  it('searches only active members in the current group with role filtering', async () => {
    const owner = await user();
    const alice = await user();
    const left = await user();
    const outsider = await user();
    const group = await service.create(
      owner,
      { name: '成员检索圈' },
      'req_member_search',
      'member-search',
    );
    groups.push(group.id);
    await db.user.update({ where: { id: alice }, data: { nickname: 'Alice 阅读' } });
    await db.user.update({ where: { id: left }, data: { nickname: 'Alice 已退出' } });
    await db.groupMember.createMany({
      data: [
        { groupId: group.id, userId: alice, role: 'MEMBER', status: 'ACTIVE' },
        { groupId: group.id, userId: left, role: 'MEMBER', status: 'LEFT' },
      ],
    });
    const page = await service.members(owner, group.id, {
      page: 1,
      pageSize: 20,
      q: ' alice ',
      role: 'MEMBER',
    });
    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.userId)).toEqual([alice]);
    await expect(
      service.members(outsider, group.id, { page: 1, pageSize: 20, q: 'Alice' }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('treats SQL-like member search q as literal text without error (B9-21)', async () => {
    const owner = await user();
    const member = await user();
    const group = await service.create(
      owner,
      { name: '检索注入圈', visibility: GroupVisibility.DISCOVERABLE },
      `req_${randomUUID()}`,
      `member-search-inject-${randomUUID()}`,
    );
    groups.push(group.id);
    await db.user.update({
      where: { id: member },
      data: { nickname: `safe_nick_${member.slice(0, 8)}` },
    });
    await db.groupMember.create({
      data: { groupId: group.id, userId: member, role: 'MEMBER', status: 'ACTIVE' },
    });
    const payloads = [
      `' OR '1'='1`,
      `%; DROP TABLE users;--`,
      `Alice%)(`,
      `${'x'.repeat(60)}`,
    ];
    for (const q of payloads) {
      await expect(
        service.members(owner, group.id, { page: 1, pageSize: 20, q }),
      ).resolves.toMatchObject({ total: 0, items: [] });
    }
    const hit = await service.members(owner, group.id, {
      page: 1,
      pageSize: 20,
      q: `safe_nick_${member.slice(0, 8)}`,
    });
    expect(hit.total).toBe(1);
    expect(hit.items[0].userId).toBe(member);
    const discover = await service.search(owner, {
      page: 1,
      pageSize: 20,
      q: `' OR '1'='1`,
    });
    expect(discover.items.every((item) => !String(item.name).includes('DROP'))).toBe(true);
  });

  it('deduplicates parallel applications and enforces reviewer role and status', async () => {
    const owner = await user();
    const applicant = await user();
    const outsider = await user();
    const group = await service.create(
      owner,
      { name: '公开学习群', visibility: GroupVisibility.DISCOVERABLE },
      'req_group_public',
      'group-create-public',
    );
    groups.push(group.id);
    const results = await Promise.all([
      service.apply(applicant, group.id, 'req_apply_1'),
      service.apply(applicant, group.id, 'req_apply_2'),
    ]);
    if (!('id' in results[0]) || !results[0].id || !('id' in results[1]) || !results[1].id)
      throw new Error('expected application');
    const applicationId = results[0].id;
    expect(applicationId).toBe(results[1].id);
    expect(
      await db.groupApplication.count({
        where: { groupId: group.id, userId: applicant, status: 'PENDING' },
      }),
    ).toBe(1);
    await expect(
      service.review(outsider, group.id, applicationId, true, 'req_bad_review'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    const accepted = await service.review(owner, group.id, applicationId, true, 'req_good_review');
    expect(accepted.status).toBe('APPROVED');
    expect(
      await db.groupMember.count({
        where: { groupId: group.id, userId: applicant, status: 'ACTIVE' },
      }),
    ).toBe(1);
    await expect(
      service.review(owner, group.id, applicationId, true, 'req_repeat_review'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      service.update(applicant, group.id, { name: '非法编辑' }, 'req_bad_update'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('applies joinPolicy snapshot under concurrent DIRECT switch (B2-30)', async () => {
    const owner = await user();
    const applicant = await user();
    const group = await service.create(
      owner,
      {
        name: '策略竞态圈',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.APPROVAL,
      },
      `req_${randomUUID()}`,
      `group-policy-race-${randomUUID()}`,
    );
    groups.push(group.id);
    const results = await Promise.allSettled([
      service.update(owner, group.id, { joinPolicy: GroupJoinPolicy.DIRECT }, `req_${randomUUID()}`),
      service.apply(applicant, group.id, `req_${randomUUID()}`),
    ]);
    expect(results.every((row) => row.status === 'fulfilled')).toBe(true);
    expect((await db.group.findUniqueOrThrow({ where: { id: group.id } })).joinPolicy).toBe(
      'DIRECT',
    );
    const member = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: group.id, userId: applicant } },
    });
    const pending = await db.groupApplication.findFirst({
      where: { groupId: group.id, userId: applicant, status: 'PENDING' },
    });
    if (member?.status === 'ACTIVE') {
      expect(pending).toBeNull();
      expect(
        await db.outboxEvent.count({
          where: { aggregateId: group.id, eventType: 'Group.MemberJoined' },
        }),
      ).toBe(1);
    } else {
      expect(pending).toBeTruthy();
      expect(member).toBeNull();
      expect(
        await db.outboxEvent.count({
          where: { aggregateId: group.id, eventType: 'Group.JoinRequested' },
        }),
      ).toBe(1);
      // 策略已切 DIRECT：再次 apply 过期 PENDING 并直加。
      const joined = await service.apply(applicant, group.id, `req_${randomUUID()}`);
      expect(joined).toMatchObject({ status: 'ACTIVE', groupId: group.id, userId: applicant });
      expect(
        (
          await db.groupMember.findUniqueOrThrow({
            where: { groupId_userId: { groupId: group.id, userId: applicant } },
          })
        ).status,
      ).toBe('ACTIVE');
      expect(
        (
          await db.groupApplication.findUniqueOrThrow({ where: { id: pending!.id } })
        ).status,
      ).toBe('EXPIRED');
    }
  });

  it('direct join is idempotent and does not create an application', async () => {
    const owner = await user();
    const member = await user();
    const group = await service.create(
      owner,
      {
        name: '直接加入群',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      'req_direct_group',
      'group-create-direct',
    );
    groups.push(group.id);
    await Promise.all([
      service.apply(member, group.id, 'req_direct_1'),
      service.apply(member, group.id, 'req_direct_2'),
    ]);
    expect(await db.groupMember.count({ where: { groupId: group.id, userId: member } })).toBe(1);
    expect(await db.groupApplication.count({ where: { groupId: group.id, userId: member } })).toBe(
      0,
    );
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: group.id, eventType: 'Group.MemberJoined' },
      }),
    ).toBe(1);
  });

  it('rolls back group, owner and audit when outbox write fails', async () => {
    const owner = await user();
    const failing = new GroupService(
      client,
      new AuditService(client),
      {
        enqueue: () => Promise.reject(new Error('outbox unavailable')),
      } as unknown as OutboxService,
      avatars,
      allowContentSafety,
    );
    await expect(
      failing.create(owner, { name: '回滚验证群' }, 'req_rollback', 'group-rollback-key'),
    ).rejects.toThrow('outbox unavailable');
    expect(
      await db.group.count({ where: { ownerId: owner, creationKey: 'group-rollback-key' } }),
    ).toBe(0);
    expect(await db.groupMember.count({ where: { userId: owner } })).toBe(0);
    expect(await db.auditLog.count({ where: { actorId: owner, action: 'GROUP_CREATE' } })).toBe(0);
  });

  it('registers every Group v1 event for worker consumption', async () => {
    const registry = new EventHandlerRegistry();
    for (const eventType of [
      'Group.Created',
      'Group.Updated',
      'Group.MemberJoined',
      'Group.JoinRequested',
      'Group.JoinApproved',
      'Group.JoinRejected',
      'Group.JoinWithdrawn',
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
            requestId: 'req_group_event',
            occurredAt: new Date().toISOString(),
          },
          db as never,
        ),
      ).resolves.toBeUndefined();
    }
  });

  it('allows retry after rejection and hides expired pending requests', async () => {
    const owner = await user();
    const applicant = await user();
    const group = await service.create(
      owner,
      { name: '审核状态群', visibility: GroupVisibility.DISCOVERABLE },
      'req_state_group',
      'group-state-key',
    );
    groups.push(group.id);
    const first = await service.apply(applicant, group.id, 'req_state_apply_1');
    if (!('id' in first) || !first.id) throw new Error('expected application');
    expect((await service.review(owner, group.id, first.id, false, 'req_reject')).status).toBe(
      'REJECTED',
    );
    const second = await service.apply(applicant, group.id, 'req_state_apply_2');
    if (!('id' in second) || !second.id) throw new Error('expected application');
    expect(second.id).not.toBe(first.id);
    await db.groupApplication.update({
      where: { id: second.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await service.applications(owner, group.id, { page: 1, pageSize: 20 })).total).toBe(0);
    await expect(
      service.review(owner, group.id, second.id, true, 'req_expired_review'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const third = await service.apply(applicant, group.id, 'req_state_apply_3');
    if (!('id' in third) || !third.id) throw new Error('expected application');
    expect(third.id).not.toBe(second.id);
    expect((await service.withdraw(applicant, group.id, third.id, 'req_withdraw')).status).toBe(
      'WITHDRAWN',
    );
  });
});
