import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { SigninService } from '../src/modules/checkin/signin.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { SigninQrService } from '../src/modules/checkin/signin-qr.service';
import { SigninTokenService } from '../src/modules/checkin/signin-token.service';
import { SigninScanRateService } from '../src/modules/checkin/signin-scan-rate.service';
import { SigninProgressService } from '../src/modules/checkin/signin-progress.service';
import { SigninMemberFilter } from '../src/modules/checkin/signin-progress.dto';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';

describe('historical unmounted compatibility: M4-BE-05 one tap signin', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const service = new SigninService(client, new AuditService(client), new OutboxService(client), {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
  const tokenService = new SigninTokenService({
    get: () => 't'.repeat(48),
  } as unknown as ConfigService<EnvironmentVariables, true>);
  const sceneStore = {
    bindToken: jest.fn().mockResolvedValue(undefined),
    getToken: jest.fn(),
    putImage: jest.fn().mockResolvedValue(undefined),
    getImage: jest.fn(),
  };
  const wechat = {
    generateMiniCode: jest
      .fn()
      .mockRejectedValue(
        new AppException(
          ErrorCode.WECHAT_SHARE_UNAVAILABLE,
          '微信分享暂不可用',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      ),
  };
  const qr = new SigninQrService(
    client,
    service,
    tokenService,
    { assertAllowed: jest.fn().mockResolvedValue(undefined) } as unknown as SigninScanRateService,
    sceneStore as never,
    new AuditService(client),
    new OutboxService(client),
    { get: () => 'pages/signin-join/index' } as never,
    wechat as never,
  );
  const progress = new SigninProgressService(client);
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const strangerId = randomUUID();
  const thirdId = randomUUID();
  const activityId = randomUUID();

  beforeAll(async () => {
    await db.$connect();
    for (const id of [ownerId, memberId, strangerId, thirdId])
      await db.user.create({ data: { id, openid: `signin-${id}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'SIGNIN',
        title: '签到活动',
        status: 'PUBLISHED',
        startAt: new Date(Date.now() - 86400000),
        members: {
          create: [
            { userId: ownerId, role: 'OWNER' },
            { userId: memberId, role: 'PARTICIPANT' },
            { userId: thirdId, role: 'PARTICIPANT' },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    const sessions = await db.checkinSession.findMany({
      where: { activityId },
      select: { id: true },
    });
    const records = await db.signinRecord.findMany({ where: { activityId }, select: { id: true } });
    const ids = [...sessions.map((row) => row.id), ...records.map((row) => row.id)];
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: ids } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((row) => row.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((row) => row.id) } } });
    await db.auditLog.deleteMany({ where: { targetId: { in: ids } } });
    await db.signinRecord.deleteMany({ where: { activityId } });
    await db.checkinSession.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId, strangerId, thirdId] } } });
    await db.$disconnect();
  });

  const body = () => ({
    title: '上午场',
    startsAt: new Date(Date.now() - 60000).toISOString(),
    endsAt: new Date(Date.now() + 600000).toISOString(),
  });

  it('limits session creation to the activity owner and validates the window', async () => {
    const input = body();
    await expect(
      service.createSession(activityId, memberId, input, `key-${randomUUID()}`, 'req'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.createSession(
        activityId,
        ownerId,
        { ...input, endsAt: input.startsAt },
        `key-${randomUUID()}`,
        'req',
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('creates a session and one record per member, with retry and concurrent deduplication', async () => {
    const input = body();
    const key = `session-${randomUUID()}`;
    const session = await service.createSession(activityId, ownerId, input, key, 'req_create');
    expect((await service.createSession(activityId, ownerId, input, key, 'req_retry')).id).toBe(
      session.id,
    );
    await expect(
      service.createSession(
        activityId,
        ownerId,
        { ...input, title: 'changed' },
        key,
        'req_conflict',
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.sign(session.id, strangerId, `sign-${randomUUID()}`, 'req'),
    ).rejects.toMatchObject({ status: 404 });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        service.sign(session.id, memberId, `sign-${randomUUID()}`, 'req_sign'),
      ),
    );
    expect(new Set(results.map((row) => row.id)).size).toBe(1);
    expect(
      await db.signinRecord.count({ where: { sessionId: session.id, userId: memberId } }),
    ).toBe(1);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: results[0].id, eventType: 'Signin.Completed' },
      }),
    ).toBe(1);
    expect(results[0].targetDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await db.checkinSession.update({
      where: { id: session.id },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    expect((await service.sign(session.id, memberId, `retry-${randomUUID()}`, 'req')).id).toBe(
      results[0].id,
    );
    await expect(
      service.sign(session.id, ownerId, `sign-${randomUUID()}`, 'req'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('scans once, rejects nonmembers and closes a session atomically', async () => {
    const session = await service.createSession(
      activityId,
      ownerId,
      body(),
      `qr-${randomUUID()}`,
      'req_qr_session',
    );
    await expect(qr.issue(session.id, strangerId)).rejects.toMatchObject({ status: 404 });
    const issued = await qr.issue(session.id, ownerId);
    const wrongActivity = tokenService.issue(
      session.id,
      randomUUID(),
      new Date(Date.now() + 60000),
    );
    await expect(
      qr.scan(
        wrongActivity.token,
        memberId,
        `scan-${randomUUID()}`,
        'req_wrong_activity',
        '127.0.0.1',
        undefined,
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      qr.scan(issued.token, strangerId, `scan-${randomUUID()}`, 'req', '127.0.0.1', undefined),
    ).rejects.toMatchObject({ status: 404 });
    const record = await qr.scan(
      issued.token,
      memberId,
      `scan-${randomUUID()}`,
      'req_scan',
      '127.0.0.1',
      'device-test',
    );
    expect(record.source).toBe('QR');
    expect(
      (
        await qr.scan(
          issued.token,
          ownerId,
          `scan-${randomUUID()}`,
          'req_owner',
          '127.0.0.1',
          undefined,
        )
      ).source,
    ).toBe('QR');
    expect(
      (await db.signinRecord.findUniqueOrThrow({ where: { id: record.id } })).tokenJti,
    ).toBeTruthy();
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: record.id, eventType: 'Signin.Completed' },
      }),
    ).toBe(1);
    await expect(
      qr.scan(issued.token, memberId, `scan-${randomUUID()}`, 'req_retry', '127.0.0.1', undefined),
    ).rejects.toMatchObject({ status: 409 });
    await expect(qr.close(session.id, memberId, 'req')).rejects.toMatchObject({ status: 404 });
    expect((await qr.close(session.id, ownerId, 'req_close')).status).toBe('CLOSED');
    expect((await qr.close(session.id, ownerId, 'req_retry')).status).toBe('CLOSED');
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: session.id, eventType: 'Signin.SessionClosed' },
      }),
    ).toBe(1);
    await expect(
      qr.scan(issued.token, thirdId, `scan-${randomUUID()}`, 'req_closed', '127.0.0.1', undefined),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rebuilds organizer progress and paged member status from source rows', async () => {
    const session = await service.createSession(
      activityId,
      ownerId,
      body(),
      `progress-${randomUUID()}`,
      'req_progress',
    );
    await expect(progress.progress(session.id, memberId)).rejects.toMatchObject({ status: 404 });
    expect(await progress.progress(session.id, ownerId)).toMatchObject({
      expected: 3,
      signed: 0,
      unsigned: 3,
      completionRate: 0,
    });
    await service.sign(session.id, memberId, `sign-${randomUUID()}`, 'req_sign');
    expect(await progress.progress(session.id, ownerId)).toMatchObject({
      expected: 3,
      signed: 1,
      unsigned: 2,
      completionRate: 33.33,
    });
    const signed = await progress.members(session.id, ownerId, {
      page: 1,
      pageSize: 1,
      status: SigninMemberFilter.SIGNED,
    });
    expect(signed).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(signed.items[0]).toMatchObject({
      userId: memberId,
      status: 'SIGNED',
      source: 'ONE_TAP',
    });
    const unsigned = await progress.members(session.id, ownerId, {
      page: 1,
      pageSize: 1,
      status: SigninMemberFilter.UNSIGNED,
    });
    expect(unsigned.total).toBe(2);
    expect(unsigned.items).toHaveLength(1);
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: thirdId } },
      data: { status: 'LEFT' },
    });
    expect(await progress.progress(session.id, ownerId)).toMatchObject({
      expected: 2,
      signed: 1,
      unsigned: 1,
      completionRate: 50,
    });
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: thirdId } },
      data: { status: 'ACTIVE' },
    });
  });
});
