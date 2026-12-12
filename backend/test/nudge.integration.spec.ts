import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';
import { NudgeMode } from '../src/modules/notification/nudge.dto';
import { NudgeService } from '../src/modules/notification/nudge.service';
import { CompletionFactService } from '../src/modules/statistics/completion-fact.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

jest.setTimeout(20_000);
describe('M6-BE-03 nudge against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const config = {
    get: () => '',
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const gateway = new NotificationGateway(config, client);
  const send = jest.spyOn(gateway, 'send').mockResolvedValue({ kind: 'SENT' });
  const avatars = {
    presentMany: jest
      .fn()
      .mockImplementation((values: Array<string | null>) =>
        Promise.resolve(values.map(() => null)),
      ),
  } as unknown as AvatarUrlPresenter;
  const service = new NudgeService(client, new AuditService(client), gateway, avatars);
  const owner = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  const outsider = randomUUID();
  const groupId = randomUUID();
  const activityId = randomUUID();
  const templateId = `nudge-${randomUUID()}`;
  const priorTemplate = process.env.WECHAT_REMINDER_TEMPLATE_ID;

  beforeAll(async () => {
    process.env.WECHAT_REMINDER_TEMPLATE_ID = templateId;
    await db.$connect();
    await db.user.createMany({
      data: [owner, first, second, outsider].map((id) => ({
        id,
        openid: `nudge-${id}`,
        avatarUrl: id === first ? '11111111-1111-4111-8111-111111111111' : null,
      })),
    });
    await db.group.create({ data: { id: groupId, ownerId: owner, name: '催办圈' } });
    await db.groupMember.createMany({
      data: [
        {
          groupId,
          userId: owner,
          role: 'OWNER',
          status: 'ACTIVE',
          joinedAt: new Date(Date.now() - 86_400_000),
        },
        {
          groupId,
          userId: first,
          role: 'MEMBER',
          status: 'ACTIVE',
          joinedAt: new Date(Date.now() - 86_400_000),
        },
        {
          groupId,
          userId: second,
          role: 'MEMBER',
          status: 'ACTIVE',
          joinedAt: new Date(Date.now() - 86_400_000),
        },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId: owner,
        groupId,
        type: 'CHECKIN',
        title: '催办测试',
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - 86_400_000),
        startAt: new Date(Date.now() - 86_400_000),
        timezone: 'Asia/Shanghai',
        rule: {
          create: {
            frequencyType: 'DAILY',
            contentRule: {
              text: { enabled: true, required: false, maxLength: 100 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
    await db.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count)
      VALUES (${first}::uuid,${templateId},'ACCEPT',2)`;
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM nudge_deliveries WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM nudge_batches WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM wechat_subscription_grants WHERE user_id=${first}::uuid`;
    await db.auditLog.deleteMany({ where: { targetId: activityId } });
    await db.activityRule.delete({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [owner, first, second, outsider] } } });
    await db.$disconnect();
    if (priorTemplate === undefined) delete process.env.WECHAT_REMINDER_TEMPLATE_ID;
    else process.env.WECHAT_REMINDER_TEMPLATE_ID = priorTemplate;
  });

  it('filters candidates, counts only sent nudges and applies per-recipient limits', async () => {
    await expect(service.candidates(outsider, activityId)).rejects.toMatchObject({ status: 404 });
    const candidates = await service.candidates(owner, activityId);
    expect(candidates.total).toBe(2);
    expect(candidates.sendableCount).toBe(1);
    expect(candidates.items.find((item) => item.userId === first)?.avatarUrl).toBeNull();
    const batchKey = randomUUID();
    const firstBatch = await service.create(
      owner,
      activityId,
      { mode: NudgeMode.INCOMPLETE },
      batchKey,
      randomUUID(),
    );
    expect(firstBatch).toMatchObject({ requestedCount: 2, sentCount: 1, skippedCount: 1 });
    expect(
      await service.create(
        owner,
        activityId,
        { mode: NudgeMode.INCOMPLETE },
        batchKey,
        randomUUID(),
      ),
    ).toEqual(firstBatch);
    expect(firstBatch.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recipientId: first, status: 'SENT' }),
        expect.objectContaining({
          recipientId: second,
          status: 'SKIPPED',
          reason: 'NO_SUBSCRIPTION',
        }),
      ]),
    );
    const secondBatch = await service.create(
      owner,
      activityId,
      { mode: NudgeMode.SINGLE, recipientId: first },
      randomUUID(),
      randomUUID(),
    );
    expect(secondBatch.details[0]).toMatchObject({ status: 'SKIPPED', reason: 'INTERVAL' });
    await db.$executeRaw`UPDATE nudge_deliveries SET sent_at=now()-interval '3 hours' WHERE activity_id=${activityId}::uuid AND status='SENT'`;
    const thirdBatch = await service.create(
      owner,
      activityId,
      { mode: NudgeMode.SINGLE, recipientId: first },
      randomUUID(),
      randomUUID(),
    );
    expect(thirdBatch.sentCount).toBe(1);
    const fourthBatch = await service.create(
      owner,
      activityId,
      { mode: NudgeMode.SINGLE, recipientId: first },
      randomUUID(),
      randomUUID(),
    );
    expect(fourthBatch.details[0]).toMatchObject({ status: 'SKIPPED', reason: 'DAILY_LIMIT' });
    expect(send).toHaveBeenCalledTimes(2);
    await expect(
      service.create(
        outsider,
        activityId,
        { mode: NudgeMode.SINGLE, recipientId: first },
        randomUUID(),
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
  it('excludes completed users and rejects a direct nudge', async () => {
    const facts = (service as unknown as { facts: CompletionFactService }).facts;
    const spy = jest
      .spyOn(facts, 'task')
      .mockResolvedValue({ required: true, completed: true } as Awaited<
        ReturnType<CompletionFactService['task']>
      >);
    try {
      const candidates = await service.candidates(owner, activityId);
      expect(candidates.total).toBe(0);
      await expect(
        service.create(
          owner,
          activityId,
          { mode: NudgeMode.SINGLE, recipientId: first },
          randomUUID(),
          randomUUID(),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('recovers stale RESERVED deliveries without resending', async () => {
    const batchId = randomUUID();
    const deliveryId = randomUUID();
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    await db.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count,reserved_count)
      VALUES (${second}::uuid,${templateId},'ACCEPT',3,1)
      ON CONFLICT (user_id,template_id) DO UPDATE SET available_count=3,reserved_count=1,grant_status='ACCEPT'`;
    await db.$executeRaw`INSERT INTO nudge_batches (id,actor_id,activity_id,business_date,request_key,request_hash,mode,status,requested_count)
      VALUES (${batchId}::uuid,${owner}::uuid,${activityId}::uuid,${day}::date,${`recover-${randomUUID()}`},${'c'.repeat(64)},'SINGLE','PROCESSING',1)`;
    await db.$executeRaw`INSERT INTO nudge_deliveries (id,batch_id,actor_id,activity_id,recipient_id,business_date,template_id,status,created_at,updated_at)
      VALUES (${deliveryId}::uuid,${batchId}::uuid,${owner}::uuid,${activityId}::uuid,${second}::uuid,${day}::date,${templateId},'RESERVED',now()-interval '10 minutes',now()-interval '10 minutes')`;
    const beforeSend = send.mock.calls.length;
    expect(await service.recoverStaleReservations(new Date(), 60_000)).toBe(1);
    expect(send.mock.calls.length).toBe(beforeSend);
    const [delivery] = await db.$queryRaw<
      Array<{ status: string; reason: string | null }>
    >`SELECT status,reason FROM nudge_deliveries WHERE id=${deliveryId}::uuid`;
    expect(delivery).toMatchObject({ status: 'UNKNOWN', reason: 'LEASE_EXPIRED' });
    const [grant] = await db.$queryRaw<
      Array<{ reserved_count: number; available_count: number }>
    >`SELECT reserved_count,available_count FROM wechat_subscription_grants WHERE user_id=${second}::uuid AND template_id=${templateId}`;
    expect(grant).toMatchObject({ reserved_count: 0, available_count: 3 });
    const [batch] = await db.$queryRaw<
      Array<{ status: string; failed_count: number }>
    >`SELECT status,failed_count FROM nudge_batches WHERE id=${batchId}::uuid`;
    expect(batch).toMatchObject({ status: 'COMPLETED', failed_count: 1 });
    expect(await service.recoverStaleReservations(new Date(), 60_000)).toBe(0);
  });
});
