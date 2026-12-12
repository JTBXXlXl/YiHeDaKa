import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { captureActivityRuleVersion } from '../src/modules/activity/activity-rule-version';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';
import { NudgeService } from '../src/modules/notification/nudge.service';
import { NotificationWorker } from '../src/modules/notification/notification.worker';
import { CompletionFactService } from '../src/modules/statistics/completion-fact.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M15 notification Worker', () => {
  // Local DBs can have hundreds of PUBLISHED CHECKIN activities; each scan walks all of them.
  jest.setTimeout(60_000);
  const db = new PrismaClient();
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const activityId = randomUUID();
  const templateId = `m15-${randomUUID()}`;
  const at = new Date('2026-11-18T11:30:00Z');
  const config = {
    get: (key: string) => (key === 'WECHAT_REMINDER_TEMPLATE_ID' ? templateId : ''),
  } as ConfigService<EnvironmentVariables, true>;
  const prisma = db as unknown as PrismaService;
  const gateway = new NotificationGateway(config, prisma);
  const send = jest.spyOn(gateway, 'send').mockResolvedValue({ kind: 'SENT' });
  const nudges = new NudgeService(prisma, new AuditService(prisma), gateway, {
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter);
  const worker = new NotificationWorker(prisma, config, gateway, nudges);

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberId].map((id) => ({ id, openid: `m15-worker-${id}` })),
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: 'Worker 提醒',
        timezone: 'Asia/Shanghai',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-17T00:00:00Z'),
        publishedAt: new Date('2026-11-17T00:00:00Z'),
        members: {
          create: {
            userId: memberId,
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-17T00:00:00Z'),
          },
        },
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailyStartTime: '18:00',
            dailyEndTime: '20:00',
            contentRule: {
              text: { enabled: true, required: false, maxLength: 100 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
    await db.$transaction(async (tx) => captureActivityRuleVersion(tx, activityId, false));
    await db.activityRuleVersion.updateMany({
      where: { activityId },
      data: { effectiveBusinessDate: new Date('2026-11-17T00:00:00Z') },
    });
    await db.$executeRaw`INSERT INTO activity_reminder_settings (activity_id,incomplete_reminder_enabled,updated_by)
      VALUES (${activityId}::uuid,true,${ownerId}::uuid)`;
    await db.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count)
      VALUES (${memberId}::uuid,${templateId},'ACCEPT',2)`;
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM notification_attempts WHERE intent_id IN (SELECT id FROM notification_intents WHERE activity_id=${activityId}::uuid)`;
    await db.$executeRaw`DELETE FROM notification_intents WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM wechat_subscription_grants WHERE user_id=${memberId}::uuid`;
    await db.$executeRaw`DELETE FROM user_reminder_preferences WHERE user_id=${memberId}::uuid`;
    await db.$executeRaw`DELETE FROM reminder_rules WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM activity_reminder_settings WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM completion_leaderboard_daily WHERE scope_id=${activityId}::uuid`;
    await db.completionFact.deleteMany({ where: { scopeId: activityId } });
    await db.activityRuleVersion.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.delete({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.userWeeklyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.userMonthlyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.globalLeaderboardParticipation.deleteMany({
      where: { userId: { in: [ownerId, memberId] } },
    });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: [ownerId, memberId] } } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('sends only once for the same member, task and business day', async () => {
    await worker.scan(at);
    const afterScan = await db.$queryRaw<
      Array<{ status: string }>
    >`SELECT status FROM notification_intents WHERE activity_id=${activityId}::uuid`;
    expect(afterScan).toEqual([{ status: 'PENDING' }]);
    await worker.run(at);
    await worker.run(at);
    expect(send).toHaveBeenCalledTimes(1);
    const intents = await db.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM notification_intents WHERE activity_id=${activityId}::uuid`;
    expect(intents).toEqual([{ status: 'SENT' }]);
    const grant = await db.$queryRaw<Array<{ available_count: number; reserved_count: number }>>`
      SELECT available_count,reserved_count FROM wechat_subscription_grants WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
    // 一次性订阅发送扣减 available_count，并释放 reserved。
    expect(grant).toEqual([{ available_count: 1, reserved_count: 0 }]);
  });

  it('cancels a reserved intent when the member leaves before delivery', async () => {
    const nextDay = new Date('2026-11-19T11:30:00Z');
    await worker.scan(nextDay);
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: memberId } },
      data: { status: 'LEFT', leftAt: nextDay },
    });
    await worker.run(nextDay);
    const intents = await db.$queryRaw<Array<{ status: string; skip_reason: string | null }>>`
      SELECT status,skip_reason FROM notification_intents WHERE activity_id=${activityId}::uuid
        AND business_date='2026-11-19'::date`;
    expect(intents).toEqual([{ status: 'SKIPPED', skip_reason: 'MEMBERSHIP_INACTIVE' }]);
    expect(send).toHaveBeenCalledTimes(1);
    const grant = await db.$queryRaw<Array<{ available_count: number; reserved_count: number }>>`
      SELECT available_count,reserved_count FROM wechat_subscription_grants WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
    // 前一用例已成功发送扣减 1；本用例跳过只释放预占，available 仍为 1。
    expect(grant).toEqual([{ available_count: 1, reserved_count: 0 }]);
  });

  // Local DBs accumulate many PUBLISHED CHECKIN activities; each scan walks all of them.
  it(
    'limits closed group reminders to active activity members and rechecks before sending',
    async () => {
    const groupId = randomUUID();
    const nextDay = new Date('2026-11-20T11:30:00Z');
    // Self-contained: closed-mode first scan must start with LEFT (no order dependency on prior cases).
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: memberId } },
      data: { status: 'LEFT', leftAt: nextDay },
    });
    await db.group.create({ data: { id: groupId, ownerId, name: 'M16 提醒圈' } });
    await db.groupMember.create({
      data: { groupId, userId: memberId, role: 'MEMBER', status: 'ACTIVE', joinedAt: at },
    });
    await db.activity.update({
      where: { id: activityId },
      data: { groupId, openToMembers: false },
    });
    try {
      await worker.scan(nextDay);
      expect(
        (
          await db.$queryRaw<
            Array<{ count: bigint }>
          >`SELECT count(*) AS count FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-20'::date`
        )[0].count,
      ).toBe(0n);
      await db.activityMember.update({
        where: { activityId_userId: { activityId, userId: memberId } },
        data: { status: 'ACTIVE', leftAt: null },
      });
      await worker.scan(nextDay);
      expect(
        (
          await db.$queryRaw<
            Array<{ count: bigint }>
          >`SELECT count(*) AS count FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-20'::date`
        )[0].count,
      ).toBe(1n);
      await db.activityMember.update({
        where: { activityId_userId: { activityId, userId: memberId } },
        data: { status: 'LEFT', leftAt: nextDay },
      });
      await worker.run(nextDay);
      const [intent] = await db.$queryRaw<
        Array<{ status: string; skip_reason: string | null }>
      >`SELECT status, skip_reason FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-20'::date`;
      expect(intent?.status).toBe('SKIPPED');
      expect(intent?.skip_reason).toBe('MEMBERSHIP_INACTIVE');
      const openDay = new Date('2026-11-21T11:30:00Z');
      await db.activity.update({ where: { id: activityId }, data: { openToMembers: true } });
      await worker.scan(openDay);
      const [openIntent] = await db.$queryRaw<
        Array<{ status: string }>
      >`SELECT status FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-21'::date`;
      expect(openIntent?.status).toBe('PENDING');
      await db.activity.update({ where: { id: activityId }, data: { openToMembers: false } });
      await worker.run(openDay);
      const [closedIntent] = await db.$queryRaw<
        Array<{ status: string; skip_reason: string | null }>
      >`SELECT status,skip_reason FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-21'::date`;
      expect(closedIntent).toEqual({ status: 'SKIPPED', skip_reason: 'MEMBERSHIP_INACTIVE' });
    } finally {
      await db.activity.update({
        where: { id: activityId },
        data: { groupId: null, openToMembers: false },
      });
      await db.groupMember.delete({ where: { groupId_userId: { groupId, userId: memberId } } });
      await db.group.delete({ where: { id: groupId } });
    }
  },
    60_000,
  );
  it(
    'sends the personal reminder first and suppresses M15 for the same day',
    async () => {
    const personalDay = new Date('2026-11-22T12:00:00Z');
    await db.activity.update({
      where: { id: activityId },
      data: { groupId: null, openToMembers: false },
    });
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: memberId } },
      data: { status: 'ACTIVE', leftAt: null },
    });
    await db.$executeRaw`UPDATE wechat_subscription_grants
      SET available_count=GREATEST(available_count, reserved_count+1), reserved_count=0
      WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
    await db.$executeRaw`INSERT INTO reminder_rules (id,user_id,activity_id,enabled,remind_time,timezone,weekdays,skip_when_completed)
      VALUES (${randomUUID()}::uuid,${memberId}::uuid,${activityId}::uuid,true,'20:00'::time,'Asia/Shanghai',ARRAY[]::smallint[],true)`;
    await worker.scan(new Date('2026-11-22T11:31:00Z'));
    const [beforePersonal] = await db.$queryRaw<Array<{ purpose: string; status: string }>>`
      SELECT purpose,status FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-22'::date`;
    expect(beforePersonal).toEqual({ purpose: 'INCOMPLETE_REMINDER', status: 'PENDING' });
    await worker.scan(personalDay);
    const intents = await db.$queryRaw<Array<{ purpose: string; status: string }>>`
      SELECT purpose,status FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-22'::date`;
    expect(intents).toEqual(
      expect.arrayContaining([
        { purpose: 'PERSONAL_REMINDER', status: 'PENDING' },
        { purpose: 'INCOMPLETE_REMINDER', status: 'SKIPPED' },
      ]),
    );
    const beforeSend = send.mock.calls.length;
    await worker.run(personalDay);
    const sent = await db.$queryRaw<Array<{ purpose: string; status: string }>>`
      SELECT purpose,status FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-22'::date`;
    expect(sent).toEqual(
      expect.arrayContaining([
        { purpose: 'PERSONAL_REMINDER', status: 'SENT' },
        { purpose: 'INCOMPLETE_REMINDER', status: 'SKIPPED' },
      ]),
    );
    expect(send.mock.calls.length).toBeGreaterThan(beforeSend);
    expect(
      send.mock.calls.some((call) => (call[0] as { purpose?: string }).purpose === 'PERSONAL_REMINDER'),
    ).toBe(true);
  },
    60_000,
  );
  it('does not retry a nonretryable personal delivery failure', async () => {
    const failedDay = new Date('2026-11-23T12:00:00Z');
    await db.$executeRaw`UPDATE wechat_subscription_grants SET available_count=available_count+1 WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
    await db.$executeRaw`INSERT INTO user_reminder_preferences (user_id,incomplete_opt_out)
      VALUES (${memberId}::uuid,true) ON CONFLICT (user_id) DO UPDATE SET incomplete_opt_out=true`;
    send.mockResolvedValueOnce({ kind: 'FAILED', code: 'INVALID_TEMPLATE' });
    const beforeSend = send.mock.calls.length;
    await worker.run(failedDay);
    await worker.run(failedDay);
    const [intent] = await db.$queryRaw<
      Array<{ purpose: string; status: string; attempts: number }>
    >`
      SELECT purpose,status,attempts FROM notification_intents WHERE activity_id=${activityId}::uuid
      AND business_date='2026-11-23'::date AND purpose='PERSONAL_REMINDER'`;
    expect(intent).toEqual({ purpose: 'PERSONAL_REMINDER', status: 'FAILED', attempts: 1 });
    expect(send.mock.calls.length).toBe(beforeSend + 1);
  });
  it('honors skipWhenCompleted while leaving personal opt-out independent', async () => {
    const facts = (worker as unknown as { facts: CompletionFactService }).facts;
    const factSpy = jest
      .spyOn(facts, 'task')
      .mockResolvedValue({ required: true, completed: true } as Awaited<
        ReturnType<CompletionFactService['task']>
      >);
    try {
      await db.$executeRaw`UPDATE wechat_subscription_grants SET available_count=available_count+1 WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
      await worker.run(new Date('2026-11-24T12:00:00Z'));
      const skipped = await db.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-24'::date`;
      expect(skipped).toEqual([]);
      await db.$executeRaw`UPDATE reminder_rules SET skip_when_completed=false WHERE activity_id=${activityId}::uuid AND user_id=${memberId}::uuid`;
      await worker.run(new Date('2026-11-25T12:00:00Z'));
      const [sent] = await db.$queryRaw<
        Array<{ purpose: string; status: string }>
      >`SELECT purpose,status FROM notification_intents WHERE activity_id=${activityId}::uuid AND business_date='2026-11-25'::date`;
      expect(sent).toEqual({ purpose: 'PERSONAL_REMINDER', status: 'SENT' });
    } finally {
      factSpy.mockRestore();
    }
  });

  it('abandons personal reminders after the 5-minute window and skips quiet hours', async () => {
    await db.$executeRaw`UPDATE reminder_rules SET remind_time='20:00'::time,skip_when_completed=true
      WHERE activity_id=${activityId}::uuid AND user_id=${memberId}::uuid`;
    await db.$executeRaw`UPDATE wechat_subscription_grants SET available_count=available_count+1
      WHERE user_id=${memberId}::uuid AND template_id=${templateId}`;
    await worker.scan(new Date('2026-11-26T12:00:00Z'));
    const [pending] = await db.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM notification_intents WHERE activity_id=${activityId}::uuid
      AND business_date='2026-11-26'::date AND purpose='PERSONAL_REMINDER'`;
    expect(pending?.status).toBe('PENDING');
    const before = send.mock.calls.length;
    await worker.run(new Date('2026-11-26T12:10:00Z'));
    expect(send.mock.calls.length).toBe(before);
    const [expired] = await db.$queryRaw<Array<{ status: string; skip_reason: string | null }>>`
      SELECT status,skip_reason FROM notification_intents WHERE activity_id=${activityId}::uuid
      AND business_date='2026-11-26'::date AND purpose='PERSONAL_REMINDER'`;
    expect(expired).toEqual({ status: 'SKIPPED', skip_reason: 'WINDOW_EXPIRED' });

    await db.$executeRaw`UPDATE reminder_rules SET remind_time='23:00'::time
      WHERE activity_id=${activityId}::uuid AND user_id=${memberId}::uuid`;
    await db.$executeRaw`INSERT INTO user_reminder_preferences (user_id,incomplete_opt_out,timezone)
      VALUES (${memberId}::uuid,false,'Asia/Shanghai')
      ON CONFLICT (user_id) DO UPDATE SET incomplete_opt_out=false,timezone='Asia/Shanghai'`;
    await worker.scan(new Date('2026-11-26T15:00:00Z'));
    const quiet = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM notification_intents WHERE activity_id=${activityId}::uuid
      AND business_date='2026-11-26'::date AND purpose='PERSONAL_REMINDER' AND status='PENDING'`;
    expect(quiet).toEqual([]);
  });
});
