import { historicalMakeup } from './helpers/historical-makeup-fixture';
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

describe('historical unmounted makeup compatibility: M4-BE-08 makeup PostgreSQL transaction', () => {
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

  it('preserves historical approval/quota and actual times while new makeup submits stay closed', async () => {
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
    ).rejects.toMatchObject({ status: 404 });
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
    const submitted = await historicalMakeup(db, first.id);
    await expect(
      createCheckin(
        { activityId, text: '关闭后禁止重提' },
        memberId,
        `closed-${randomUUID()}`,
        'closed-submit',
        first.id,
      ),
    ).rejects.toMatchObject({ status: 404 });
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

describe('historical unmounted makeup compatibility: M4-BE-08 makeup group OWNER gate', () => {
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

describe('historical unmounted makeup compatibility: M4-BE-08 makeup P3 reject/expire/quota/rule-change', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const makeup = new MakeupService(client, audit, outbox, {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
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
  const dayAgo = (n: number) =>
    activityBusinessDay(new Date(Date.now() - n * 86_400_000), 'Asia/Shanghai');
  const targetRecent = dayAgo(1);
  const targetOlder = dayAgo(2);
  const targetStale = dayAgo(20);

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `makeup-p3-o-${ownerId}` },
        { id: memberId, openid: `makeup-p3-m-${memberId}` },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '补卡 P3',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt: new Date(Date.now() - 30 * 86_400_000),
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
    const requests = await db.makeupRequest.findMany({
      where: { activityId },
      select: { id: true },
    });
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true },
    });
    const aggregateIds = [
      activityId,
      ...requests.map((r) => r.id),
      ...submissions.map((s) => s.id),
    ];
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: aggregateIds } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((e) => e.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
    await db.auditLog.deleteMany({ where: { targetId: { in: aggregateIds } } });
    await db.makeupRecord.deleteMany({ where: { request: { activityId } } });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: submissions.map((s) => s.id) } },
    });
    await db.checkinSubmission.deleteMany({ where: { activityId } });
    await db.makeupRequest.deleteMany({ where: { activityId } });
    await db.makeupRule.deleteMany({ where: { activityId } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: [ownerId, memberId] } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('rejects without comment, persists REJECTED with reason, and frees quota for reapply', async () => {
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 7,
        monthlyQuota: 2,
        activityQuota: 1,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'p3-rule-reject',
    );
    const applied = await makeup.request(
      activityId,
      memberId,
      { targetDate: targetRecent, reason: '漏打一天' },
      `p3-rej-${randomUUID()}`,
      'p3-rej-apply',
    );
    await expect(
      makeup.review(applied.id, ownerId, 'REJECTED', {}, 'p3-rej-empty'),
    ).rejects.toMatchObject({ status: 400 });
    const rejected = await makeup.review(
      applied.id,
      ownerId,
      'REJECTED',
      { comment: '材料不足请重申' },
      'p3-rej-ok',
    );
    expect(rejected).toMatchObject({ status: 'REJECTED', reviewComment: '材料不足请重申' });
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: applied.id, eventType: 'Makeup.Rejected' },
      }),
    ).toBe(1);
    await expect(
      makeup.request(
        activityId,
        memberId,
        { targetDate: targetOlder },
        `p3-quota-block-${randomUUID()}`,
        'p3-should-work-after-reject',
      ),
    ).resolves.toMatchObject({ status: 'PENDING' });
    const pending = await db.makeupRequest.findFirstOrThrow({
      where: { activityId, userId: memberId, targetDate: new Date(`${targetOlder}T00:00:00.000Z`) },
    });
    await makeup.review(
      pending.id,
      ownerId,
      'REJECTED',
      { comment: '清空额度测试' },
      'p3-clear-older',
    );
  });

  it('persists EXPIRED on next apply and refuses review after window', async () => {
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 7,
        monthlyQuota: 5,
        activityQuota: 5,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'p3-rule-expire',
    );
    const pending = await makeup.request(
      activityId,
      memberId,
      { targetDate: targetRecent, reason: '待过期' },
      `p3-exp-${randomUUID()}`,
      'p3-exp-apply',
    );
    await db.makeupRequest.update({
      where: { id: pending.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await expect(
      makeup.review(pending.id, ownerId, 'APPROVED', { comment: '太晚了' }, 'p3-exp-review'),
    ).rejects.toMatchObject({ code: 'MAKEUP_WINDOW_EXPIRED', status: 409 });
    const reapplied = await makeup.request(
      activityId,
      memberId,
      { targetDate: targetRecent, reason: '过期后再申' },
      `p3-exp-re-${randomUUID()}`,
      'p3-exp-reapply',
    );
    expect(reapplied.status).toBe('PENDING');
    expect((await db.makeupRequest.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      'EXPIRED',
    );
    await expect(
      makeup.request(
        activityId,
        memberId,
        { targetDate: targetStale },
        `p3-stale-${randomUUID()}`,
        'p3-stale-window',
      ),
    ).rejects.toMatchObject({ code: 'MAKEUP_WINDOW_EXPIRED', status: 409 });
  });

  it('enforces activity quota after COMPLETED and keeps rule snapshots after mid-change', async () => {
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 14,
        monthlyQuota: null,
        activityQuota: 1,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'p3-rule-quota',
    );
    // Clear reserved rows from prior cases so activityQuota=1 is measurable.
    await db.makeupRequest.updateMany({
      where: {
        activityId,
        userId: memberId,
        status: { in: ['PENDING', 'APPROVED'] },
      },
      data: { status: 'REJECTED', reviewComment: '清理', reviewedAt: new Date() },
    });
    const day = dayAgo(3);
    const applied = await makeup.request(
      activityId,
      memberId,
      { targetDate: day },
      `p3-quota-${randomUUID()}`,
      'p3-quota-apply',
    );
    const snap = await db.makeupRequest.findUniqueOrThrow({ where: { id: applied.id } });
    expect(snap).toMatchObject({ countForStreak: false, countForLeaderboard: false });
    const originalExpiresAt = snap.expiresAt;
    await makeup.review(applied.id, ownerId, 'APPROVED', {}, 'p3-quota-approve');
    await historicalMakeup(db, applied.id);
    expect((await db.makeupRequest.findUniqueOrThrow({ where: { id: applied.id } })).status).toBe(
      'COMPLETED',
    );

    await expect(
      makeup.request(
        activityId,
        memberId,
        { targetDate: dayAgo(4) },
        `p3-quota-exceed-${randomUUID()}`,
        'p3-quota-exceed',
      ),
    ).rejects.toMatchObject({ code: 'MAKEUP_QUOTA_EXCEEDED', status: 409 });

    // Mid-change: raise quota and flip streak/board flags; completed snapshot stays frozen.
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 3,
        monthlyQuota: null,
        activityQuota: 3,
        requiresApproval: true,
        restoreStreak: true,
        countForLeaderboard: true,
      },
      'p3-rule-changed',
    );
    const afterChange = await db.makeupRequest.findUniqueOrThrow({ where: { id: applied.id } });
    expect(afterChange).toMatchObject({
      countForStreak: false,
      countForLeaderboard: false,
      status: 'COMPLETED',
    });
    expect(afterChange.expiresAt.getTime()).toBe(originalExpiresAt.getTime());

    // dayAgo(2) stays inside the shortened 3-day window; dayAgo(4) would be MAKEUP_WINDOW_EXPIRED.
    const fresh = await makeup.request(
      activityId,
      memberId,
      { targetDate: dayAgo(2) },
      `p3-new-snap-${randomUUID()}`,
      'p3-new-snap',
    );
    expect(await db.makeupRequest.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({
      countForStreak: true,
      countForLeaderboard: true,
    });

    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: false,
        requestWindowDays: 14,
        monthlyQuota: null,
        activityQuota: 3,
        requiresApproval: true,
        restoreStreak: true,
        countForLeaderboard: true,
      },
      'p3-rule-disabled',
    );
    await expect(
      makeup.request(
        activityId,
        memberId,
        { targetDate: dayAgo(5) },
        `p3-disabled-${randomUUID()}`,
        'p3-disabled',
      ),
    ).rejects.toMatchObject({ status: 409 });

    await expect(
      createCheckin(
        { activityId, text: '完成后重复补交' },
        memberId,
        `p3-resubmit-${randomUUID()}`,
        'p3-resubmit',
        applied.id,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('rejects lowering activityQuota below reserved occupancy (B5-25)', async () => {
    // Isolate from prior COMPLETED rows that permanently occupy activityQuota.
    await db.makeupRequest.updateMany({
      where: { activityId, userId: memberId },
      data: { status: 'EXPIRED' },
    });
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 14,
        monthlyQuota: null,
        activityQuota: 2,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'gap-quota-high',
    );
    // Keep imported VALID history intact; reserve two previously unused business days.
    const first = await makeup.request(
      activityId,
      memberId,
      { targetDate: dayAgo(4) },
      `gap-q1-${randomUUID()}`,
      'gap-q1',
    );
    const second = await makeup.request(
      activityId,
      memberId,
      { targetDate: dayAgo(5) },
      `gap-q2-${randomUUID()}`,
      'gap-q2',
    );
    expect(first.status).toBe('PENDING');
    expect(second.status).toBe('PENDING');

    await expect(
      makeup.upsertRule(
        activityId,
        ownerId,
        {
          enabled: true,
          requestWindowDays: 14,
          monthlyQuota: null,
          activityQuota: 1,
          requiresApproval: true,
          restoreStreak: false,
          countForLeaderboard: false,
        },
        'gap-quota-lower',
      ),
    ).rejects.toMatchObject({ code: 'MAKEUP_QUOTA_EXCEEDED', status: 409 });

    const rule = await db.makeupRule.findUniqueOrThrow({ where: { activityId } });
    expect(rule.activityQuota).toBe(2);
  });

  it('rejects closed makeup submits without changing an occupied historical day', async () => {
    await db.makeupRequest.updateMany({
      where: { activityId, userId: memberId, status: { in: ['PENDING', 'APPROVED'] } },
      data: { status: 'REJECTED', reviewComment: '清理', reviewedAt: new Date() },
    });
    await makeup.upsertRule(
      activityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 14,
        monthlyQuota: null,
        activityQuota: null,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'gap-daily-rule',
    );
    const target = dayAgo(6);
    // Seed then soft-delete so apply is allowed; restore VALID after approve to fill daily quota.
    const seededId = randomUUID();
    await db.checkinSubmission.create({
      data: {
        id: seededId,
        activityId,
        userId: memberId,
        targetDate: new Date(`${target}T00:00:00.000Z`),
        submittedAt: new Date(`${target}T12:00:00.000Z`),
        status: 'DELETED',
        deletedAt: new Date(),
        idempotencyKey: `gap-seed-${randomUUID()}`,
        requestHash: 'b'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '原日打卡',
            contentText: '原日打卡',
            changeType: 'CREATE',
            createdBy: memberId,
          },
        },
      },
    });

    const applied = await makeup.request(
      activityId,
      memberId,
      { targetDate: target },
      `gap-daily-${randomUUID()}`,
      'gap-daily-apply',
    );
    await makeup.review(applied.id, ownerId, 'APPROVED', {}, 'gap-daily-approve');
    await db.checkinSubmission.update({
      where: { id: seededId },
      data: { status: 'VALID', deletedAt: null },
    });

    await expect(
      createCheckin(
        { activityId, text: '补交撞日额' },
        memberId,
        `gap-daily-sub-${randomUUID()}`,
        'gap-daily-submit',
        applied.id,
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    expect((await db.makeupRequest.findUniqueOrThrow({ where: { id: applied.id } })).status).toBe(
      'APPROVED',
    );
  });
});
