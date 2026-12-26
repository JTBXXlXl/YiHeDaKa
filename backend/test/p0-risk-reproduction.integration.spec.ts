import { isFullJestDatabase } from './helpers/isolated-test-target';
import { randomUUID } from 'node:crypto';
import { access, rm } from 'node:fs/promises';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { resolve } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import Redis from 'ioredis';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { DomainEventProcessor } from '../src/infrastructure/outbox/domain-event.processor';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import { OutboxRelayService } from '../src/infrastructure/outbox/outbox-relay.service';
import type { QueuedDomainEvent } from '../src/infrastructure/outbox/outbox.types';
import { DOMAIN_EVENTS_CONSUMER } from '../src/infrastructure/queue/queue.constants';
import { RedisThrottlerStorage } from '../src/common/http/redis-throttler.storage';
import { ExportService } from '../src/modules/export/export.service';
import { ExportWorker } from '../src/modules/export/export.worker';
import { ExportField, ExportType } from '../src/modules/export/export.dto';
import { ExportSourceService } from '../src/modules/export/export-source.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { SummaryService } from '../src/modules/statistics/summary.service';

// Explicit opt-in: preserve the safety invariants that exposed the defects.
// Never target application DBs.
describe('P0 safety invariants: deterministic risk reproduction', () => {
  jest.setTimeout(25_000);
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const ownerId = randomUUID();
  const activityId = randomUUID();
  const eventIds: string[] = [];
  let connected = false;
  const root = `tmp/p0-risk-objects-${randomUUID()}`;
  const audit = new AuditService(client);
  const summary = new SummaryService(client, audit);
  const storage = new StorageGateway({
    get: (key: string) => (key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? root : ''),
  } as ConfigService<EnvironmentVariables, true>);
  const service = new ExportService(client, summary, storage, audit, {
    add: () => Promise.resolve({}),
  } as unknown as Queue);
  const source = new ExportSourceService(client, summary);
  const processor = new DomainEventProcessor(client, new EventHandlerRegistry(), {} as never);

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL ?? 'http://invalid');
    if (
      !isFullJestDatabase(target) &&
      (process.env.EASYHE_P0_ISOLATED !== '1' ||
        target.hostname !== '127.0.0.1' ||
        target.pathname !== '/easyhe_qa')
    )
      throw new Error('Requires explicit isolated easyhe_qa database opt-in');
    await db.$connect();
    connected = true;
    await db.user.create({ data: { id: ownerId, openid: `qa-p0-${ownerId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: 'P0 isolated export fixture',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-01T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-01T00:00:00Z'),
          },
        },
      },
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (!connected) {
      await db.$disconnect();
      return;
    }
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
    await db.auditLog.deleteMany({ where: { actorId: ownerId } });
    await db.exportJob.deleteMany({ where: { creatorId: ownerId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.deleteMany({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: ownerId } });
    await db.$disconnect();
    await rm(resolve(root), { recursive: true, force: true });
  });

  async function fixtureEvent() {
    const event = await db.outboxEvent.create({
      data: {
        aggregateType: 'System',
        aggregateId: randomUUID(),
        eventType: 'System.NoopRequested',
        version: 1,
        payload: {},
        requestId: `qa-p0-${randomUUID()}`,
        status: 'DISPATCHING',
        lockedAt: new Date(),
      },
    });
    eventIds.push(event.id);
    const data: QueuedDomainEvent = {
      eventId: event.id,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      version: event.version,
      payload: event.payload,
      requestId: event.requestId,
      occurredAt: event.createdAt.toISOString(),
    };
    return {
      event,
      data,
      job: { id: event.id, data, opts: { attempts: 1 }, attemptsMade: 1 } as Job<QueuedDomainEvent>,
    };
  }

  it('EX-V01: a succeeded export must retain its object after overlapping executions', async () => {
    const task = await service.create(
      ownerId,
      {
        activityId,
        exportType: ExportType.MEMBER,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [ExportField.NICKNAME],
      },
      `qa-p0-${randomUUID()}`,
      'qa-p0-export',
    );
    await db.exportJob.update({ where: { id: task.id }, data: { status: 'PROCESSING' } });
    let uploads = 0;
    const uploadedKeys: string[] = [];
    let releaseFirst!: () => void;
    const bothAtUpload = new Promise<void>((done) => {
      releaseFirst = done;
    });
    const put = storage.putExport.bind(storage);
    const spy = jest.spyOn(storage, 'putExport').mockImplementation(async (id, path, attemptId) => {
      uploads++;
      if (uploads === 1) {
        await bothAtUpload;
      } else {
        releaseFirst();
        await waitFor(
          async () =>
            (await db.exportJob.findUniqueOrThrow({ where: { id } })).status === 'SUCCEEDED',
        );
      }
      const key = await put(id, path, attemptId);
      uploadedKeys.push(key);
      return key;
    });
    try {
      const first = new ExportWorker(client, summary, storage, service, audit, source);
      const second = new ExportWorker(client, summary, storage, service, audit, source);
      const job = { name: 'export', data: { id: task.id } } as Job<{ id?: string }>;
      await Promise.all([first.process(job), second.process(job)]);
      const row = await db.exportJob.findUniqueOrThrow({ where: { id: task.id } });
      const objectExists = await access(resolve(root, row.objectKey!)).then(
        () => true,
        () => false,
      );
      console.info('QA_EVIDENCE', {
        candidate: 'EX-V01',
        uploads,
        status: row.status,
        objectExists,
      });
      expect(uploads).toBe(2);
      expect(row.status).toBe('SUCCEEDED');
      expect(objectExists).toBe(true);
      expect(new Set(uploadedKeys).size).toBe(2);
      expect(row.objectKey).toBe(uploadedKeys[0]);
      expect(
        await access(resolve(root, uploadedKeys[1])).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    } finally {
      spy.mockRestore();
      releaseFirst();
    }
  });

  it('EX-18: cancellation during upload deletes only the unpublished attempt object', async () => {
    const task = await service.create(
      ownerId,
      {
        activityId,
        exportType: ExportType.MEMBER,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [ExportField.NICKNAME],
      },
      `qa-cancel-${randomUUID()}`,
      'qa-p0-cancel',
    );
    const put = storage.putExport.bind(storage);
    let uploadedKey = '';
    const spy = jest.spyOn(storage, 'putExport').mockImplementation(async (id, path, attemptId) => {
      uploadedKey = await put(id, path, attemptId);
      await service.cancel(ownerId, id, 'qa-p0-cancel-upload');
      return uploadedKey;
    });
    try {
      const worker = new ExportWorker(client, summary, storage, service, audit, source);
      await worker.process({ name: 'export', data: { id: task.id } } as Job<{ id?: string }>);
      const row = await db.exportJob.findUniqueOrThrow({ where: { id: task.id } });
      expect(row.status).toBe('CANCELLED');
      expect(row.objectKey).toBeNull();
      expect(uploadedKey).not.toBe('');
      expect(
        await access(resolve(root, uploadedKey)).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
      expect(
        await db.auditLog.count({ where: { targetId: task.id, action: 'EXPORT_SUCCEEDED' } }),
      ).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('IF-V01 consumer: a late exhausted-failure callback must not downgrade PUBLISHED', async () => {
    const { event, job } = await fixtureEvent();
    await processor.process(job);
    await processor.onFailed(job, new Error('injected late failure'));
    const row = await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    const receipts = await db.processedEvent.count({
      where: { eventId: event.id, consumer: DOMAIN_EVENTS_CONSUMER },
    });
    console.info('QA_EVIDENCE', { candidate: 'IF-V01-consumer', status: row.status, receipts });
    expect(receipts).toBe(1);
    expect(row.status).toBe('PUBLISHED');
  });

  it('EX-25: legacy and attempt-specific export keys remain readable and removable', async () => {
    const id = randomUUID();
    const legacyKey = `exports/${id}.xlsx`;
    const bytes = Buffer.from('isolated legacy export fixture');
    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    await storage.putLocal(legacyKey, { bytes, sizeBytes: bytes.length, mimeType });
    const attemptKey = await storage.putExport(id, resolve(root, legacyKey));
    expect(attemptKey).not.toBe(legacyKey);
    for (const key of [legacyKey, attemptKey]) {
      const grant = storage.accessUrl(key, id, 'DOWNLOAD', mimeType);
      const token = new URL(grant.url, 'http://localhost').searchParams.get('token')!;
      const opened = await storage.readLocalStream(id, token);
      expect(opened).not.toBeNull();
      const chunks: Buffer[] = [];
      for await (const chunk of opened!.stream) chunks.push(Buffer.from(chunk as Buffer));
      expect(Buffer.concat(chunks)).toEqual(bytes);
      await storage.delete(key);
      expect(await storage.head(key)).toBeNull();
    }
  });

  it('IF-V01 relay: lost publish acknowledgement must not downgrade committed consumption', async () => {
    const { event, job } = await fixtureEvent();
    const relay = new OutboxRelayService(
      client,
      {
        get: () => 5,
      } as never,
      {
        getJob: () => Promise.resolve(null),
        add: async () => {
          await processor.process(job);
          throw new Error('injected lost publish acknowledgement');
        },
      } as unknown as Queue<QueuedDomainEvent>,
    );
    const claimed = {
      id: event.id,
      aggregate_type: event.aggregateType,
      aggregate_id: event.aggregateId,
      event_type: event.eventType,
      version: event.version,
      payload: event.payload,
      request_id: event.requestId,
      retry_count: event.retryCount,
      created_at: event.createdAt,
    };
    await (relay as unknown as { publish(value: typeof claimed): Promise<void> }).publish(claimed);
    const row = await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    const receipts = await db.processedEvent.count({ where: { eventId: event.id } });
    console.info('QA_EVIDENCE', { candidate: 'IF-V01-relay', status: row.status, receipts });
    expect(receipts).toBe(1);
    expect(row.status).toBe('PUBLISHED');
  });

  it('IF-16: a late nonterminal failure must not poison successful retry metadata', async () => {
    const { event, job } = await fixtureEvent();
    await processor.process(job);
    await processor.onFailed(
      { ...job, opts: { attempts: 5 } } as Job<QueuedDomainEvent>,
      new Error('late retry'),
    );
    const row = await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(row.status).toBe('PUBLISHED');
    expect(row.lastErrorCode).toBeNull();
    expect(row.retryCount).toBe(0);
  });

  it('IF-13: stale failed queue reconciliation must preserve committed consumption', async () => {
    const { event, job } = await fixtureEvent();
    await processor.process(job);
    const relay = new OutboxRelayService(
      client,
      { get: () => 5 } as never,
      {
        getJob: () =>
          Promise.resolve({ getState: () => Promise.resolve('failed'), attemptsMade: 5 }),
      } as unknown as Queue<QueuedDomainEvent>,
    );
    const claimed = {
      id: event.id,
      aggregate_type: event.aggregateType,
      aggregate_id: event.aggregateId,
      event_type: event.eventType,
      version: event.version,
      payload: event.payload,
      request_id: event.requestId,
      retry_count: event.retryCount,
      created_at: event.createdAt,
    };
    await (relay as unknown as { publish(value: typeof claimed): Promise<void> }).publish(claimed);
    const row = await db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(row.status).toBe('PUBLISHED');
    expect(row.lastErrorCode).toBeNull();
  });

  it('IF-V02: rate limiter must fail closed and recover after a prolonged Redis outage', async () => {
    const sockets = new Set<Socket>();
    let proxy: Server;
    const makeProxy = () =>
      createServer((incoming) => {
        const upstream = connect(Number(process.env.REDIS_PORT), '127.0.0.1');
        for (const socket of [incoming, upstream]) {
          sockets.add(socket);
          socket.on('close', () => sockets.delete(socket));
          socket.on('error', () => {
            incoming.destroy();
            upstream.destroy();
          });
        }
        incoming.pipe(upstream).pipe(incoming);
      });
    proxy = makeProxy();
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
    const port = (proxy.address() as { port: number }).port;
    const config = {
      get: (key: string) =>
        ({
          REDIS_HOST: '127.0.0.1',
          REDIS_PORT: port,
          REDIS_DB: 0,
          REDIS_PASSWORD: '',
          QUEUE_PREFIX: `qa-recovery-${randomUUID()}`,
        })[key as 'REDIS_HOST'],
    } as unknown as ConfigService<EnvironmentVariables, true>;
    const limiter = new RedisThrottlerStorage(config);
    const redis = (limiter as unknown as { redis: Redis }).redis;
    let reconnects = 0;
    redis.on('reconnecting', () => {
      reconnects++;
    });
    try {
      expect((await limiter.increment('qa', 60_000, 120, 60_000, 'default')).totalHits).toBe(1);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => proxy.close(() => done()));
      // Stay down beyond the old two-retry budget. Accept both old terminal
      // behavior and a repaired client still retrying; assert recovery below.
      await waitFor(() => Promise.resolve(redis.status === 'end' || reconnects >= 3), 6000);
      await expect(limiter.increment('qa', 60_000, 120, 60_000, 'default')).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
      });
      proxy = makeProxy();
      await new Promise<void>((done) => proxy.listen(port, '127.0.0.1', done));
      const probe = new Redis({ host: '127.0.0.1', port, maxRetriesPerRequest: 1 });
      try {
        expect(await probe.ping()).toBe('PONG');
      } finally {
        probe.disconnect();
      }
      await new Promise((done) => setTimeout(done, 1500));
      const outcome = await limiter.increment('qa', 60_000, 120, 60_000, 'default').then(
        (value) => ({ recovered: true, hits: value.totalHits, code: 'OK' }),
        (error: { code?: string }) => ({ recovered: false, hits: null, code: error.code }),
      );
      console.info('QA_EVIDENCE', {
        candidate: 'IF-V02',
        redisStatus: redis.status,
        upstream: 'PONG',
        ...outcome,
      });
      expect(outcome.recovered).toBe(true);
    } finally {
      limiter.onModuleDestroy();
      for (const socket of sockets) socket.destroy();
      if (proxy.listening) await new Promise<void>((done) => proxy.close(() => done()));
    }
  });
});

async function waitFor(predicate: () => Promise<boolean>, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('Timed out waiting for deterministic test barrier');
}
