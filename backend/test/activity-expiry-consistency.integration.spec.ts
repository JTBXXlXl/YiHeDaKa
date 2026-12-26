import { isFullJestDatabase } from './helpers/isolated-test-target';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ActivityStatus, PrismaClient, UploadCategory, type Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Test } from '@nestjs/testing';
import { ActivityController } from '../src/modules/activity/activity.controller';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import type { EnvironmentVariables } from '../src/config/environment';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ActivityExpiryService } from '../src/modules/activity/activity-expiry.service';
import { effectiveActivity } from '../src/modules/activity/activity-expiry.policy';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ReopenActivityDto } from '../src/modules/activity/activity.dto';
import { captureActivityRuleVersion } from '../src/modules/activity/activity-rule-version';
import { endAtFromTargetDays, businessDateAt } from '../src/modules/activity/target-checkin-window';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { InviteService } from '../src/modules/invite/invite.service';
import { UploadService } from '../src/modules/file/upload.service';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { allowContentSafety, acceptMediaReview } from './content-safety.stub';

describe('P1-01 expiry read/write consistency (isolated PostgreSQL only)', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const owner = randomUUID();
  const stranger = randomUUID();
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const activities = new ActivityService(
    client,
    {} as GroupActivityAccessService,
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const expiry = new ActivityExpiryService(client, audit, outbox);
  const invites = new InviteService(client, {} as GroupService, activities, audit, outbox);
  const storage = {
    bucket: () => 'isolated',
    issue: () => Promise.resolve({ mode: 'local' }),
    isLocal: () => false,
    head: () =>
      Promise.resolve({
        objectKey: 'source.png',
        etag: 'source',
        sizeBytes: 10,
        mimeType: 'image/png',
      }),
    seal: () =>
      Promise.resolve({
        objectKey: 'sealed.png',
        etag: 'sealed',
        sizeBytes: 10,
        mimeType: 'image/png',
      }),
    prefix: () => Promise.resolve(Buffer.from('89504e470d0a1a0a', 'hex')),
    delete: () => Promise.resolve(),
  } as unknown as StorageGateway;
  const config = {
    get: (key: string) =>
      ({ UPLOAD_MAX_IMAGE_MB: 10, UPLOAD_MAX_TOTAL_MB: 100, UPLOAD_MAX_IMAGE_COUNT: 9 })[key],
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const uploads = new UploadService(
    client,
    new UploadPolicy(config),
    storage,
    {} as VideoMetadataProbe,
    {} as AudioMetadataProbe,
    audit,
    outbox,
    allowContentSafety,
    acceptMediaReview,
  );
  const uploadInput = (activityId: string) => ({
    activityId,
    batchId: randomUUID(),
    category: UploadCategory.IMAGE,
    originalName: 'test.png',
    mimeType: 'image/png',
    sizeBytes: 10,
  });
  const reopenInput = (expectedRuleVersion = 1) => ({ targetCheckinDays: 3, expectedRuleVersion });

  async function fixture(
    status: ActivityStatus = 'PUBLISHED',
    overrides: Partial<Prisma.ActivityUncheckedCreateInput> = {},
  ) {
    const startAt = new Date(Date.now() - 3 * 86400000);
    const row = await db.activity.create({
      data: {
        id: randomUUID(),
        ownerId: owner,
        type: 'CHECKIN',
        title: 'isolated expiry fixture',
        status,
        startAt,
        endAt: endAtFromTargetDays(startAt, 'Asia/Shanghai', 1),
        timezone: 'Asia/Shanghai',
        targetCheckinDays: 1,
        ...overrides,
        rule: {
          create: {
            frequencyType: 'DAILY',
            contentRule: { text: { enabled: true, maxLength: 5000 }, minimumContentTypes: 1 },
          },
        },
        members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE', joinedAt: startAt } },
      },
    });
    await db.$transaction((tx) => captureActivityRuleVersion(tx, row.id, false));
    return row;
  }
  async function invitation(activityId: string) {
    const code = randomBytes(32).toString('base64url');
    const row = await db.invite.create({
      data: {
        codeHash: createHash('sha256').update(code).digest('hex'),
        targetType: 'ACTIVITY',
        activityId,
        inviterId: owner,
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
    return { ...row, code };
  }
  const events = (id: string, type?: string) =>
    db.outboxEvent.count({ where: { aggregateId: id, ...(type ? { eventType: type } : {}) } });
  async function history(activityId: string, submittedAt: Date) {
    return db.checkinSubmission.create({
      data: {
        activityId,
        userId: owner,
        targetDate: new Date(`${businessDateAt(submittedAt, 'Asia/Shanghai')}T00:00:00Z`),
        submittedAt,
        status: 'VALID',
        idempotencyKey: randomUUID(),
        requestHash: '0'.repeat(64),
      },
    });
  }
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? 'http://invalid');
    if (
      !isFullJestDatabase(url) &&
      (process.env.EASYHE_P1_ISOLATED !== '1' ||
        url.hostname !== '127.0.0.1' ||
        url.pathname !== '/p1_01')
    )
      throw new Error('Run scripts/p1-01-isolated-regression.cjs; application DBs are forbidden');
    await db.$connect();
    await db.user.createMany({
      data: [owner, stranger].map((id) => ({ id, openid: `p1-01-${id}` })),
    });
  });
  afterAll(() => db.$disconnect()); // The runner destroys the entire owned throwaway container.

  it('uses the exact deadline for effective status without changing stored state', async () => {
    const a = await fixture();
    expect(effectiveActivity(a, new Date(a.endAt!.getTime() - 1)).status).toBe('PUBLISHED');
    expect(effectiveActivity(a, a.endAt!).status).toBe('ENDED');
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('PUBLISHED');
  });
  it('reports ENDED and blocks editing before the expiry worker runs', async () => {
    const a = await fixture();
    expect((await activities.get(owner, a.id)).status).toBe('ENDED');
    await expect(
      activities.update(owner, a.id, { title: 'changed' }, 'edit'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).title).toBe(a.title);
    expect(await events(a.id)).toBe(0);
  });
  it('rechecks expiry after content review and under the edit row lock', async () => {
    const a = await fixture('PUBLISHED', { endAt: new Date(Date.now() + 3600000) });
    const safety = {
      assertTextAllowed: jest.fn(async () => {
        await db.activity.update({
          where: { id: a.id },
          data: { endAt: new Date(Date.now() - 1) },
        });
      }),
    };
    const service = new ActivityService(
      client,
      {} as GroupActivityAccessService,
      new ActivityRulePolicy(),
      audit,
      outbox,
      safety as unknown as typeof allowContentSafety,
    );
    await expect(service.update(owner, a.id, { title: 'late edit' }, 'edit')).rejects.toMatchObject(
      { code: 'CONFLICT' },
    );
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).title).toBe(a.title);
  });
  it('rejects publish retries for effectively ended tasks', async () => {
    const a = await fixture();
    await expect(activities.publish(owner, a.id, 'publish')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(await events(a.id)).toBe(0);
  });
  it('rejects new uploads and creates no session for an effectively ended task', async () => {
    const a = await fixture();
    await expect(
      uploads.create(uploadInput(a.id), owner, randomUUID(), 'upload'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(await db.uploadSession.count({ where: { activityId: a.id } })).toBe(0);
  });
  it('rechecks upload admission after filename review', async () => {
    const a = await fixture('PUBLISHED', { endAt: new Date(Date.now() + 3600000) });
    const safety = {
      assertTextAllowed: jest.fn(async () => {
        await db.activity.update({
          where: { id: a.id },
          data: { endAt: new Date(Date.now() - 1) },
        });
      }),
    };
    const service = new UploadService(
      client,
      new UploadPolicy(config),
      storage,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      audit,
      outbox,
      safety as unknown as typeof allowContentSafety,
      acceptMediaReview,
    );
    await expect(
      service.create(uploadInput(a.id), owner, randomUUID(), 'upload'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(await db.uploadSession.count({ where: { activityId: a.id } })).toBe(0);
  });
  it('rejects completing a pending upload after the activity deadline without creating a file', async () => {
    const a = await fixture('PUBLISHED', { endAt: new Date(Date.now() + 3600000) });
    const session = await uploads.create(uploadInput(a.id), owner, randomUUID(), 'upload');
    await db.activity.update({ where: { id: a.id }, data: { endAt: new Date(Date.now() - 1) } });
    await expect(uploads.complete(session.id, owner, 'complete')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect((await db.uploadSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe(
      'PENDING',
    );
    expect(await db.file.count({ where: { uploadSessionId: session.id } })).toBe(0);
  });
  it('rejects invitation creation for an effectively ended task', async () => {
    const a = await fixture();
    await expect(
      invites.create(owner, { targetType: 'ACTIVITY', targetId: a.id }, 'invite'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(await db.invite.count({ where: { activityId: a.id } })).toBe(0);
  });
  it('resolves valid codes and scenes as UNAVAILABLE when their task has expired', async () => {
    const a = await fixture();
    const i = await invitation(a.id);
    const scene = await invites.bindScene(i.id, i.code);
    expect((await invites.resolve(owner, i.code)).status).toBe('UNAVAILABLE');
    expect((await invites.resolveScene(owner, scene)).status).toBe('UNAVAILABLE');
  });
  it('rejects creating carriers for an effectively ended task', async () => {
    const a = await fixture();
    const i = await invitation(a.id);
    await expect(invites.verifyCarrier(owner, i.id, i.code)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
  it('join still rejects expired activities without spending uses or creating membership', async () => {
    const a = await fixture();
    const i = await invitation(a.id);
    await expect(invites.join(stranger, i.code, 'join')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect((await db.invite.findUniqueOrThrow({ where: { id: i.id } })).usedCount).toBe(0);
    expect(await db.inviteClaim.count({ where: { inviteId: i.id } })).toBe(0);
  });
  it('immediately archives an expired row with exactly one expiry transition', async () => {
    const a = await fixture();
    expect((await activities.archive(owner, a.id, 'archive')).status).toBe('ARCHIVED');
    const saved = await db.activity.findUniqueOrThrow({ where: { id: a.id } });
    expect(saved.endedAt).toEqual(a.endAt);
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
    expect(await events(a.id, 'Activity.Archived')).toBe(1);
    await activities.archive(owner, a.id, 'repeat');
    await expiry.processDue();
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
  });
  it('archives atomically and rolls expiry back when the archive event fails', async () => {
    const a = await fixture();
    const original = outbox.enqueue.bind(outbox);
    const enqueue = jest.spyOn(outbox, 'enqueue');
    enqueue.mockImplementation((event, tx) =>
      event.eventType === 'Activity.Archived'
        ? Promise.reject(new Error('outbox failed'))
        : original(event, tx),
    );
    try {
      await expect(activities.archive(owner, a.id, 'archive')).rejects.toThrow('outbox failed');
    } finally {
      enqueue.mockRestore();
    }
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('PUBLISHED');
    expect(await events(a.id)).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: a.id } })).toBe(0);
  });
  it('uses endAt rather than request time when ending an expired task', async () => {
    const a = await fixture();
    await activities.end(owner, a.id, 'end');
    await activities.end(owner, a.id, 'repeat');
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).endedAt).toEqual(a.endAt);
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
  });
  it('does not archive a live published task or draft', async () => {
    for (const status of ['PUBLISHED', 'DRAFT'] as const) {
      const a = await fixture(status, { endAt: new Date(Date.now() + 3600000) });
      await expect(activities.archive(owner, a.id, 'archive')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    }
  });
  it('reopens an effectively ended task with a new window, target and immutable old snapshot', async () => {
    const a = await fixture();
    const old = await db.activityRuleVersion.findMany({ where: { activityId: a.id } });
    const before = Date.now();
    const result = await activities.reopen(owner, a.id, reopenInput(), 'reopen');
    expect(result.status).toBe('PUBLISHED');
    expect(result.ruleVersion).toBe(2);
    expect(result.targetCheckinDays).toBe(3);
    expect(result.startAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(result.endAt).toEqual(endAtFromTargetDays(result.startAt, 'Asia/Shanghai', 3));
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).endedAt).toBeNull();
    expect(
      await db.activityRuleVersion.findMany({ where: { activityId: a.id, version: 1 } }),
    ).toEqual(old);
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
    expect(await events(a.id, 'Activity.Published')).toBe(1);
  });
  it('reopens manually ended tasks and does not erase same-day historical checkins', async () => {
    const a = await fixture('ENDED', {
      endedAt: new Date(),
      endAt: new Date(Date.now() + 3600000),
    });
    const h = await history(a.id, new Date(Date.now() - 60000));
    const result = await activities.reopen(owner, a.id, reopenInput(), 'reopen');
    expect(result.targetCheckinCompletedDays).toBe(0);
    expect(await db.checkinSubmission.findUnique({ where: { id: h.id } })).not.toBeNull();
    await history(a.id, new Date());
    expect((await activities.get(owner, a.id)).targetCheckinCompletedDays).toBe(1);
  });
  it('rejects archived, draft and still-live activities without lifecycle side effects', async () => {
    for (const status of ['ARCHIVED', 'DRAFT', 'PUBLISHED'] as const) {
      const a = await fixture(status, { endAt: new Date(Date.now() + 3600000) });
      await expect(activities.reopen(owner, a.id, reopenInput(), 'reopen')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(await events(a.id)).toBe(0);
    }
  });
  it('fences duplicate and stale reopen requests, even after another end', async () => {
    const a = await fixture();
    await activities.reopen(owner, a.id, reopenInput(), 'first');
    await expect(activities.reopen(owner, a.id, reopenInput(), 'retry')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await activities.end(owner, a.id, 'end');
    await expect(activities.reopen(owner, a.id, reopenInput(), 'late retry')).rejects.toMatchObject(
      { code: 'CONFLICT' },
    );
    expect((await activities.reopen(owner, a.id, reopenInput(2), 'fresh')).ruleVersion).toBe(3);
  });
  it('does not let a non-owner reopen or archive', async () => {
    const a = await fixture();
    await expect(activities.reopen(stranger, a.id, reopenInput(), 'bad')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(activities.archive(stranger, a.id, 'bad')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(await events(a.id)).toBe(0);
  });
  it('rolls back expiry, snapshots and reopening on Outbox failure', async () => {
    const a = await fixture();
    const original = outbox.enqueue.bind(outbox);
    const enqueue = jest.spyOn(outbox, 'enqueue');
    enqueue.mockImplementation((event, tx) =>
      event.eventType === 'Activity.Published'
        ? Promise.reject(new Error('outbox failed'))
        : original(event, tx),
    );
    try {
      await expect(activities.reopen(owner, a.id, reopenInput(), 'reopen')).rejects.toThrow(
        'outbox failed',
      );
    } finally {
      enqueue.mockRestore();
    }
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).startAt).toEqual(
      a.startAt,
    );
    expect(await events(a.id)).toBe(0);
    expect(await db.activityRuleVersion.count({ where: { activityId: a.id } })).toBe(1);
  });
  it('serializes two simultaneous reopen requests to a single new round', async () => {
    const a = await fixture();
    const results = await Promise.allSettled([
      activities.reopen(owner, a.id, reopenInput(), 'one'),
      activities.reopen(owner, a.id, reopenInput(), 'two'),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await events(a.id, 'Activity.Published')).toBe(1);
    expect(await db.activityRuleVersion.count({ where: { activityId: a.id } })).toBe(2);
  });
  it('expiry worker and immediate archive do not duplicate the ended event', async () => {
    const a = await fixture();
    await Promise.all([activities.archive(owner, a.id, 'archive'), expiry.processDue()]);
    expect((await db.activity.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('ARCHIVED');
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
  });
  it('expiry worker cannot end a newly reopened round using its former deadline', async () => {
    const a = await fixture();
    await Promise.all([
      activities.reopen(owner, a.id, reopenInput(), 'reopen'),
      expiry.processDue(),
    ]);
    const saved = await db.activity.findUniqueOrThrow({ where: { id: a.id } });
    expect(saved.status).toBe('PUBLISHED');
    expect(saved.endAt!.getTime()).toBeGreaterThan(Date.now());
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
  });

  it('a simultaneous archive and reopen have exactly one winner', async () => {
    const a = await fixture();
    const results = await Promise.allSettled([
      activities.archive(owner, a.id, 'archive'),
      activities.reopen(owner, a.id, reopenInput(), 'reopen'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const saved = await db.activity.findUniqueOrThrow({ where: { id: a.id } });
    expect(['PUBLISHED', 'ARCHIVED']).toContain(saved.status);
    expect(await events(a.id, 'Activity.Ended')).toBe(1);
    expect(
      (await events(a.id, 'Activity.Published')) + (await events(a.id, 'Activity.Archived')),
    ).toBe(1);
  });

  it('keeps last-day progress for legacy non-midnight deadlines', async () => {
    const a = await fixture('PUBLISHED', { endAt: new Date(Date.now() + 3600000) });
    await history(a.id, new Date());
    expect((await activities.get(owner, a.id)).targetCheckinCompletedDays).toBe(1);
  });

  it('serves the reopen POST route and enforces DTO validation before mutations', async () => {
    const module = await Test.createTestingModule({
      controllers: [ActivityController],
      providers: [
        { provide: ActivityService, useValue: activities },
        { provide: ContentSafetyDraftService, useValue: {} },
      ],
    })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const req = context.switchToHttp().getRequest();
          req.authUser = { id: owner, status: 'ACTIVE' };
          req.requestId = randomUUID();
          return true;
        },
      })
      .compile();
    const app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    try {
      const a = await fixture();
      const url = `${await app.getUrl()}/api/v1/activities/${a.id}/reopen`;
      for (const body of [
        {},
        { ...reopenInput(), unexpected: true },
        { ...reopenInput(), targetCheckinDays: null },
      ]) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        });
        expect(res.status).toBe(400);
        await res.arrayBuffer();
      }
      expect(await events(a.id)).toBe(0);
      const post = () =>
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(reopenInput()),
          signal: AbortSignal.timeout(5000),
        });
      const first = await post();
      expect(first.status).toBe(200);
      expect(((await first.json()) as { status: string }).status).toBe('PUBLISHED');
      const retry = await post();
      expect(retry.status).toBe(409);
      await retry.arrayBuffer();
      expect(await events(a.id, 'Activity.Published')).toBe(1);
    } finally {
      await app.close();
    }
  });
  it.each([
    {},
    { targetCheckinDays: null, expectedRuleVersion: 1 },
    { targetCheckinDays: 0, expectedRuleVersion: 1 },
    { targetCheckinDays: 367, expectedRuleVersion: 1 },
    { targetCheckinDays: 1, expectedRuleVersion: 0 },
    { targetCheckinDays: '3', expectedRuleVersion: 1 },
  ])('rejects invalid reopen DTO %j', (body) => {
    expect(
      validateSync(plainToInstance(ReopenActivityDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }).length,
    ).toBeGreaterThan(0);
  });
});
