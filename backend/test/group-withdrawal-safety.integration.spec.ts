import { isFullJestDatabase } from './helpers/isolated-test-target';
import { randomUUID } from 'node:crypto';
import { PrismaClient, type GroupJoinPolicy } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { GroupService } from '../src/modules/group/group.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { allowContentSafety } from './content-safety.stub';

describe('P1-03 withdrawal lookup and state safety (isolated PostgreSQL only)', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const owner = randomUUID(),
    applicant = randomUUID(),
    other = randomUUID();
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null) => Promise.resolve(value),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const service = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const page = { page: 1, pageSize: 100 };
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? 'http://invalid');
    if (
      !isFullJestDatabase(url) &&
      (process.env.EASYHE_P1_03_ISOLATED !== '1' ||
        url.hostname !== '127.0.0.1' ||
        url.pathname !== '/p1_03')
    )
      throw new Error(
        'Use scripts/p1-03-isolated-regression.cjs; business databases are forbidden',
      );
    await db.$connect();
    await db.user.createMany({
      data: [owner, applicant, other].map((id) => ({ id, openid: `p1-03-${id}` })),
    });
  });
  afterAll(() => db.$disconnect());
  async function fixture(joinPolicy: GroupJoinPolicy = 'APPROVAL', expired = false) {
    const group = await db.group.create({
      data: {
        name: `withdraw-${randomUUID()}`,
        ownerId: owner,
        visibility: 'DISCOVERABLE',
        joinPolicy,
        members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
    const application = await db.groupApplication.create({
      data: {
        groupId: group.id,
        userId: applicant,
        expiresAt: new Date(Date.now() + (expired ? -86400000 : 86400000)),
      },
    });
    return { group, application };
  }
  async function memberCount(groupId: string) {
    return db.groupMember.count({ where: { groupId, userId: applicant } });
  }
  const events = (groupId: string) => db.outboxEvent.count({ where: { aggregateId: groupId } });

  it('detail, search and mine expose only the viewer pending ID without creating anything', async () => {
    const { group, application } = await fixture();
    const detail = await service.get(applicant, group.id);
    const search = await service.search(applicant, { ...page, q: group.name });
    const mine = await service.mine(applicant, page);
    for (const row of [detail, search.items[0], mine.items.find((item) => item.id === group.id)])
      expect(row).toMatchObject({ applicationId: application.id, applicationStatus: 'PENDING' });
    expect(await memberCount(group.id)).toBe(0);
    expect(await db.groupApplication.count({ where: { groupId: group.id } })).toBe(1);
    expect(await events(group.id)).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: application.id } })).toBe(0);
  });
  it('different users see their own pending ID, never another applicant ID', async () => {
    const { group, application } = await fixture();
    const second = await db.groupApplication.create({
      data: { groupId: group.id, userId: other, expiresAt: new Date(Date.now() + 86400000) },
    });
    expect(((await service.get(other, group.id)) as { applicationId?: string }).applicationId).toBe(
      second.id,
    );
    const search = await service.search(other, { ...page, q: group.name });
    expect(search.items[0].applicationId).toBe(second.id);
    expect(search.items[0].applicationId).not.toBe(application.id);
  });
  it('an anonymous search never exposes application IDs', async () => {
    const { group } = await fixture();
    const result = await service.search(null, { ...page, q: group.name });
    expect(result.items[0]).toMatchObject({ applicationId: null, applicationStatus: null });
  });
  it('a user without an application receives null instead of someone else ID', async () => {
    const { group } = await fixture();
    expect(await service.get(other, group.id)).toMatchObject({
      applicationId: null,
      applicationStatus: null,
    });
  });
  it('expired pending applications are not returned as a withdrawable ID', async () => {
    const { group, application } = await fixture('APPROVAL', true);
    expect(await service.get(applicant, group.id)).toMatchObject({
      applicationId: null,
      applicationStatus: null,
    });
    expect((await service.search(applicant, { ...page, q: group.name })).items[0]).toMatchObject({
      applicationId: null,
      applicationStatus: null,
    });
    expect((await service.mine(applicant, page)).items.some((item) => item.id === group.id)).toBe(
      false,
    );
    expect(
      (await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('PENDING');
    expect(await memberCount(group.id)).toBe(0);
  });
  it('withdrawal after APPROVAL switches to DIRECT never joins or creates a new application', async () => {
    const { group, application } = await fixture();
    await db.group.update({ where: { id: group.id }, data: { joinPolicy: 'DIRECT' } });
    expect(
      await service.withdraw(applicant, group.id, application.id, 'withdraw-direct'),
    ).toMatchObject({ id: application.id, status: 'WITHDRAWN' });
    expect(await memberCount(group.id)).toBe(0);
    expect(await db.groupApplication.count({ where: { groupId: group.id } })).toBe(1);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: group.id, eventType: 'Group.MemberJoined' },
      }),
    ).toBe(0);
    expect(await events(group.id)).toBe(1);
  });
  it('withdrawal by a known expired PENDING ID preserves existing semantics without reapplying', async () => {
    const { group, application } = await fixture('DIRECT', true);
    await service.withdraw(applicant, group.id, application.id, 'old-id');
    expect(await memberCount(group.id)).toBe(0);
    expect(await db.groupApplication.count({ where: { groupId: group.id } })).toBe(1);
    expect(
      (await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('WITHDRAWN');
  });
  it('approval winning before withdrawal cannot be reported as a withdrawal', async () => {
    const { group, application } = await fixture();
    await service.review(owner, group.id, application.id, true, 'approve');
    const count = await events(group.id);
    await expect(
      service.withdraw(applicant, group.id, application.id, 'too-late'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      (await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('APPROVED');
    expect(await memberCount(group.id)).toBe(1);
    expect(await events(group.id)).toBe(count);
  });
  it('another applicant cannot withdraw an ID belonging to someone else', async () => {
    const { group, application } = await fixture();
    await expect(service.withdraw(other, group.id, application.id, 'idor')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(
      (await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('PENDING');
    expect(await events(group.id)).toBe(0);
  });
  it('an application ID cannot be mixed with a different group ID', async () => {
    const a = await fixture(),
      b = await fixture();
    await expect(
      service.withdraw(applicant, b.group.id, a.application.id, 'wrong-group'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(await events(b.group.id)).toBe(0);
  });
  it('repeated withdrawal creates exactly one audit/event and no membership', async () => {
    const { group, application } = await fixture();
    await service.withdraw(applicant, group.id, application.id, 'first');
    await expect(
      service.withdraw(applicant, group.id, application.id, 'retry'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await events(group.id)).toBe(1);
    expect(
      await db.auditLog.count({
        where: { targetId: application.id, action: 'GROUP_JOIN_WITHDRAW' },
      }),
    ).toBe(1);
    expect(await memberCount(group.id)).toBe(0);
  });
  it('an Outbox failure rolls back withdrawal and its audit', async () => {
    const { group, application } = await fixture();
    const enqueue = jest.spyOn(outbox, 'enqueue').mockRejectedValueOnce(new Error('outbox failed'));
    try {
      await expect(
        service.withdraw(applicant, group.id, application.id, 'rollback'),
      ).rejects.toThrow('outbox failed');
    } finally {
      enqueue.mockRestore();
    }
    expect(
      (await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } })).status,
    ).toBe('PENDING');
    expect(await db.auditLog.count({ where: { targetId: application.id } })).toBe(0);
    expect(await events(group.id)).toBe(0);
  });
  it('simultaneous approval and withdrawal have one consistent winner', async () => {
    const { group, application } = await fixture();
    const results = await Promise.allSettled([
      service.review(owner, group.id, application.id, true, 'approve-race'),
      service.withdraw(applicant, group.id, application.id, 'withdraw-race'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const saved = await db.groupApplication.findUniqueOrThrow({ where: { id: application.id } });
    expect(['APPROVED', 'WITHDRAWN']).toContain(saved.status);
    expect(await memberCount(group.id)).toBe(saved.status === 'APPROVED' ? 1 : 0);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: group.id, eventType: 'Group.JoinWithdrawn' },
      }),
    ).toBe(saved.status === 'WITHDRAWN' ? 1 : 0);
  });
});
