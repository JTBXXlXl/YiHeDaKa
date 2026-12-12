import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { FileService } from '../src/modules/file/file.service';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';

describe('M4-BE-08 makeup PostgreSQL transaction', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const safety = {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService;
  const makeup = new MakeupService(client, audit, outbox, safety);
  const checkins = new CheckinService(
    client,
    { assertBindable: jest.fn() } as unknown as FileService,
    audit,
    outbox,
    allowContentSafety,
  );
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    checkins.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const activityId = randomUUID();
  const targetDate = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `makeup-${ownerId}` },
        { id: memberId, openid: `makeup-${memberId}` },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '补卡测试',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 5 * 86_400_000),
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: false, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: memberId, status: 'ACTIVE' },
          ],
        },
      },
    });
  });
  afterAll(async () => {
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      include: { versions: true },
    });
    const eventIds = (
      await db.outboxEvent.findMany({
        where: {
          aggregateId: {
            in: [
              activityId,
              ...submissions.map((x) => x.id),
              ...(
                await db.makeupRequest.findMany({ where: { activityId }, select: { id: true } })
              ).map((x) => x.id),
            ],
          },
        },
        select: { id: true },
      })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
    await db.auditLog.deleteMany({
      where: {
        targetId: {
          in: [
            activityId,
            ...submissions.map((x) => x.id),
            ...(
              await db.makeupRequest.findMany({ where: { activityId }, select: { id: true } })
            ).map((x) => x.id),
          ],
        },
      },
    });
    await db.makeupRecord.deleteMany({ where: { request: { activityId } } });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: submissions.map((x) => x.id) } },
    });
    await db.checkinSubmission.deleteMany({ where: { activityId } });
    await db.makeupRequest.deleteMany({ where: { activityId } });
    await db.makeupRule.deleteMany({ where: { activityId } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: [ownerId, memberId] } } });
    await db.userWeeklyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.userMonthlyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.globalLeaderboardParticipation.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('enforces approval, concurrent quota, idempotency and actual submission time', async () => {
    const rule = {
      enabled: true,
      requestWindowDays: 7,
      monthlyQuota: 1,
      activityQuota: 1,
      requiresApproval: true,
      restoreStreak: false,
      countForLeaderboard: false,
    };
    await expect(
      makeup.upsertRule(activityId, memberId, rule, 'unauthorized'),
    ).rejects.toMatchObject({ status: 404 });
    await makeup.upsertRule(activityId, ownerId, rule, 'rule');
    const key = `makeup-${randomUUID()}`;
    const first = await makeup.request(
      activityId,
      memberId,
      { targetDate, reason: '补学' },
      key,
      'apply',
    );
    expect(
      (await makeup.request(activityId, memberId, { targetDate, reason: '补学' }, key, 'retry')).id,
    ).toBe(first.id);
    await expect(
      createCheckin(
        { activityId, text: '补学内容' },
        memberId,
        `submit-${randomUUID()}`,
        'early',
        first.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      makeup.review(first.id, memberId, 'APPROVED', {}, 'bad-review'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      makeup.request(activityId, memberId, { targetDate }, `second-${randomUUID()}`, 'over'),
    ).rejects.toMatchObject({ status: 409 });
    await makeup.review(first.id, ownerId, 'APPROVED', { comment: '同意补卡' }, 'approve');
    expect(
      (safety as unknown as { assertTextAllowed: jest.Mock }).assertTextAllowed.mock.calls,
    ).toHaveLength(2);
    await makeup.review(first.id, ownerId, 'APPROVED', { comment: '同意补卡' }, 'approve-retry');
    expect(
      (safety as unknown as { assertTextAllowed: jest.Mock }).assertTextAllowed.mock.calls,
    ).toHaveLength(2);
    const submitKey = `submit-${randomUUID()}`;
    const submitted = await createCheckin(
      { activityId, text: '补学内容' },
      memberId,
      submitKey,
      'submit',
      first.id,
    );
    expect(
      (
        await createCheckin(
          { activityId, text: '补学内容' },
          memberId,
          submitKey,
          'retry-submit',
          first.id,
        )
      ).id,
    ).toBe(submitted.id);
    const record = await db.makeupRecord.findUniqueOrThrow({ where: { requestId: first.id } });
    expect(record.targetDate.toISOString().slice(0, 10)).toBe(targetDate);
    expect(record.actualSubmittedAt.getTime()).toBe(submitted.submittedAt.getTime());
    expect((await db.makeupRequest.findUniqueOrThrow({ where: { id: first.id } })).status).toBe(
      'COMPLETED',
    );
    expect(await db.makeupRecord.count({ where: { requestId: first.id } })).toBe(1);
    expect(
      (
        await db.userActivityDailyStat.findUniqueOrThrow({
          where: {
            activityId_userId_statDate: {
              activityId,
              userId: memberId,
              statDate: new Date(`${targetDate}T00:00:00.000Z`),
            },
          },
        })
      ).validSubmissionCount,
    ).toBe(1);
    const fact = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: memberId,
          statDate: new Date(`${targetDate}T00:00:00.000Z`),
        },
      },
    });
    expect(fact).toMatchObject({
      completed: true,
      completionSource: 'MAKEUP',
      onTime: false,
      currentStreak: 0,
      metricVersion: 1,
    });
    const today = await createCheckin(
      { activityId, text: '今日正常学习' },
      memberId,
      `today-${randomUUID()}`,
      'today',
    );
    const todayFact = await db.userActivityDailyStat.findUniqueOrThrow({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: memberId,
          statDate: new Date(`${today.targetDate}T00:00:00.000Z`),
        },
      },
    });
    expect(todayFact).toMatchObject({ completionSource: 'NORMAL', currentStreak: 1 });
  });

  it('serializes concurrent applications for one target day', async () => {
    const attempts = await Promise.allSettled([
      makeup.request(activityId, ownerId, { targetDate }, `parallel-${randomUUID()}`, 'parallel-a'),
      makeup.request(activityId, ownerId, { targetDate }, `parallel-${randomUUID()}`, 'parallel-b'),
    ]);
    expect(attempts.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.makeupRequest.count({ where: { activityId, userId: ownerId, status: 'PENDING' } }),
    ).toBe(1);
    const accepted = attempts.find((item) => item.status === 'fulfilled');
    if (!accepted || accepted.status !== 'fulfilled') throw new Error('application missing');
    await makeup.review(accepted.value.id, ownerId, 'REJECTED', { comment: '资料不足' }, 'reject');
    const reapplied = await makeup.request(
      activityId,
      ownerId,
      { targetDate },
      `reapply-${randomUUID()}`,
      'reapply',
    );
    expect(reapplied.status).toBe('PENDING');
  });
});

describe('M4-BE-08 makeup group OWNER gate', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const makeup = new MakeupService(client, new AuditService(client), new OutboxService(client), {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
  const ownerId = randomUUID();
  const adminId = randomUUID();
  const memberId = randomUUID();
  const groupId = randomUUID();
  const activityId = randomUUID();
  const targetDate = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `makeup-g-owner-${ownerId}` },
        { id: adminId, openid: `makeup-g-admin-${adminId}` },
        { id: memberId, openid: `makeup-g-member-${memberId}` },
      ],
    });
    await db.group.create({
      data: {
        id: groupId,
        ownerId,
        name: '补卡圈',
        status: 'ACTIVE',
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: adminId, role: 'ADMIN', status: 'ACTIVE' },
            { userId: memberId, role: 'MEMBER', status: 'ACTIVE' },
          ],
        },
      },
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: adminId,
        groupId,
        type: 'CHECKIN',
        title: '圈内补卡',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 5 * 86_400_000),
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: false, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: {
          create: [
            { userId: adminId, role: 'OWNER', status: 'ACTIVE' },
            { userId: ownerId, status: 'ACTIVE' },
            { userId: memberId, status: 'ACTIVE' },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await db.makeupRecord.deleteMany({ where: { request: { activityId } } });
    await db.makeupRequest.deleteMany({ where: { activityId } });
    await db.makeupRule.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, adminId, memberId] } } });
    await db.$disconnect();
  });

  it('forces approval and only circle OWNER may configure/review', async () => {
    const ruleInput = {
      enabled: true,
      requestWindowDays: 7,
      monthlyQuota: 2,
      activityQuota: null as number | null,
      requiresApproval: false,
      restoreStreak: false,
      countForLeaderboard: false,
    };
    await expect(
      makeup.upsertRule(activityId, adminId, ruleInput, 'admin-rule'),
    ).rejects.toMatchObject({
      status: 404,
    });
    const rule = await makeup.upsertRule(activityId, ownerId, ruleInput, 'owner-rule');
    expect(rule.requiresApproval).toBe(true);
    const applied = await makeup.request(
      activityId,
      memberId,
      { targetDate, reason: '漏打' },
      `g-req-${randomUUID()}`,
      'g-apply',
    );
    expect(applied.status).toBe('PENDING');
    await expect(
      makeup.review(applied.id, adminId, 'APPROVED', {}, 'admin-approve'),
    ).rejects.toMatchObject({ status: 404 });
    const approved = await makeup.review(applied.id, ownerId, 'APPROVED', {}, 'owner-approve');
    expect(approved.status).toBe('APPROVED');
  });
});
