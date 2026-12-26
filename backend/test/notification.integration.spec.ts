import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';
import { NotificationService } from '../src/modules/notification/notification.service';

describe('M15 notification settings and grant accounting', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const gateway = {
    send: jest.fn(),
    sendProbe: jest.fn(),
  } as unknown as NotificationGateway;
  const service = new NotificationService(client, new AuditService(client), gateway);
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const templateId = `test-${randomUUID()}`;

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, outsiderId].map((id) => ({ id, openid: `m15-${id}` })),
    });
    await db.activity.create({
      data: { id: activityId, ownerId, type: 'CHECKIN', title: '提醒测试', startAt: new Date() },
    });
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM wechat_subscription_receipts WHERE user_id IN (${ownerId}::uuid,${outsiderId}::uuid)`;
    await db.$executeRaw`DELETE FROM wechat_subscription_grants WHERE user_id IN (${ownerId}::uuid,${outsiderId}::uuid)`;
    await db.$executeRaw`DELETE FROM user_reminder_preferences WHERE user_id IN (${ownerId}::uuid,${outsiderId}::uuid)`;
    await db.$executeRaw`DELETE FROM reminder_rules WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM activity_reminder_settings WHERE activity_id=${activityId}::uuid`;
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, outsiderId] } } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, outsiderId] } } });
    await db.$disconnect();
  });

  it('allows only the creator to change independent switches', async () => {
    expect(await service.settings(ownerId, activityId)).toEqual({
      systemPushEnabled: false,
      incompleteReminderEnabled: false,
    });
    await expect(
      service.updateSettings(
        outsiderId,
        activityId,
        { systemPushEnabled: true, incompleteReminderEnabled: true },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await service.updateSettings(
        ownerId,
        activityId,
        { systemPushEnabled: false, incompleteReminderEnabled: true },
        randomUUID(),
      ),
    ).toEqual({ systemPushEnabled: false, incompleteReminderEnabled: true });
  });

  it('counts a subscription once per idempotency key and isolates users', async () => {
    const key = randomUUID();
    const body = { templateId, grantStatus: 'ACCEPT' as const };
    // 一次性订阅：ACCEPT +1；同幂等键不重复累加。
    expect(
      (await service.recordSubscription(ownerId, body, key, randomUUID())).availableCount,
    ).toBe(1);
    expect(
      (await service.recordSubscription(ownerId, body, key, randomUUID())).availableCount,
    ).toBe(1);
    await expect(
      service.recordSubscription(ownerId, { ...body, grantStatus: 'REJECT' }, key, randomUUID()),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (await service.recordSubscription(ownerId, body, randomUUID(), randomUUID())).availableCount,
    ).toBe(2);
    const rejected = await service.recordSubscription(
      ownerId,
      { templateId, grantStatus: 'REJECT' },
      randomUUID(),
      randomUUID(),
    );
    expect(rejected.grantStatus).toBe('REJECT');
    expect(rejected.availableCount).toBe(2);
    expect((await service.me(outsiderId)).subscriptions).toEqual([]);
    expect((await service.preference(ownerId, true, randomUUID())).incompleteOptOut).toBe(true);
  });
  it('stores only an eligible user personal reminder rule', async () => {
    await db.activity.update({
      where: { id: activityId },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await db.activityMember.create({
      data: { activityId, userId: ownerId, status: 'ACTIVE', joinedAt: new Date() },
    });
    const body = {
      enabled: true,
      remindTime: '19:30',
      timezone: 'Asia/Shanghai',
      weekdays: [1, 3, 5],
      skipWhenCompleted: true,
    };
    await expect(service.putRule(outsiderId, activityId, body, randomUUID())).rejects.toMatchObject(
      { status: 404 },
    );
    expect(await service.putRule(ownerId, activityId, body, randomUUID())).toEqual({
      activityId,
      ...body,
    });
    expect(await service.rule(ownerId, activityId)).toEqual({ activityId, ...body });
    expect((await service.me(ownerId)).rules).toContainEqual({ activityId, ...body });
    expect((await service.me(outsiderId)).rules).toEqual([]);
    expect(await service.deleteRule(ownerId, activityId, randomUUID())).toEqual({
      activityId,
      enabled: false,
    });
    expect(await service.rule(ownerId, activityId)).toBeNull();
  });
});
