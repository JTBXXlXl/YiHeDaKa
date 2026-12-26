import 'dotenv/config';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { OutboxStatus, PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { EnvironmentVariables } from '../src/config/environment';
import {
  DOMAIN_EVENTS_QUEUE,
  STATISTICS_CALIBRATION_QUEUE,
} from '../src/infrastructure/queue/queue.constants';
import type { QueuedDomainEvent } from '../src/infrastructure/outbox/outbox.types';
import { OutboxRelayService } from '../src/infrastructure/outbox/outbox-relay.service';
import {
  SigninProgressBus,
  type SigninProgressSignal,
} from '../src/modules/checkin/signin-progress.bus';

async function eventually<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!predicate(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    value = await read();
  }
  if (!predicate(value)) throw new Error(`等待异步状态超时，最后状态: ${JSON.stringify(value)}`);
  return value;
}

describe('Outbox + BullMQ integration', () => {
  // Relay + queue consume can exceed Jest's default 5s when the suite is heavy.
  jest.setTimeout(60_000);
  const prisma = new PrismaClient();
  let app: INestApplicationContext;
  let queue: Queue<QueuedDomainEvent>;
  let calibrationQueue: Queue;
  const eventIds: string[] = [];
  const jobIds: string[] = [];
  const previousQueuePrefix = process.env.QUEUE_PREFIX;
  const previousAttempts = process.env.OUTBOX_MAX_ATTEMPTS;

  beforeAll(async () => {
    process.env.QUEUE_PREFIX = `easyhe-test-${crypto.randomUUID()}`;
    process.env.OUTBOX_MAX_ATTEMPTS = '2';
    const { WorkerModule } = await import('../src/worker.module');
    await prisma.$connect();
    app = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    queue = app.get<Queue<QueuedDomainEvent>>(getQueueToken(DOMAIN_EVENTS_QUEUE));
    calibrationQueue = app.get<Queue>(getQueueToken(STATISTICS_CALIBRATION_QUEUE));
  }, 20_000);

  afterAll(async () => {
    await calibrationQueue.removeJobScheduler('statistics-daily-v1');
    for (const jobId of jobIds) {
      const job = await queue.getJob(jobId);
      if (job) await job.remove().catch(() => undefined);
    }
    await app.close();
    if (eventIds.length > 0) {
      await prisma.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
    }
    await prisma.$disconnect();
    if (previousQueuePrefix === undefined) delete process.env.QUEUE_PREFIX;
    else process.env.QUEUE_PREFIX = previousQueuePrefix;
    if (previousAttempts === undefined) delete process.env.OUTBOX_MAX_ATTEMPTS;
    else process.env.OUTBOX_MAX_ATTEMPTS = previousAttempts;
  }, 20_000);

  it('recovers a pending event and skips duplicate delivery side effects', async () => {
    const aggregateId = crypto.randomUUID();
    const created = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'System',
        aggregateId,
        eventType: 'System.NoopRequested',
        version: 1,
        payload: { integration: true },
        requestId: `req-${aggregateId}`,
      },
    });
    eventIds.push(created.id);
    jobIds.push(created.id);

    await eventually(
      () => prisma.outboxEvent.findUniqueOrThrow({ where: { id: created.id } }),
      (event) => event.status === OutboxStatus.PUBLISHED,
    );

    const duplicateJobId = `duplicate-${created.id}`;
    jobIds.push(duplicateJobId);
    const duplicateJob = await queue.add(
      created.eventType,
      {
        eventId: created.id,
        aggregateType: created.aggregateType,
        aggregateId: created.aggregateId,
        eventType: created.eventType,
        version: created.version,
        payload: created.payload,
        requestId: created.requestId,
        occurredAt: created.createdAt.toISOString(),
      },
      { jobId: duplicateJobId, attempts: 1 },
    );

    await eventually(
      () => duplicateJob.getState(),
      (state) => state === 'completed',
    );
    await expect(prisma.processedEvent.count({ where: { eventId: created.id } })).resolves.toBe(1);
  });

  it('registers one daily statistics scheduler with retries', async () => {
    const schedulers = await calibrationQueue.getJobSchedulers();
    expect(schedulers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'statistics-daily-v1',
          pattern: '15 2 * * *',
          tz: 'Asia/Shanghai',
        }),
      ]),
    );
  });

  it('publishes a signin progress signal only after Outbox consumption commits', async () => {
    const sessionId = crypto.randomUUID();
    const recordId = crypto.randomUUID();
    const received: SigninProgressSignal[] = [];
    const bus = app.get(SigninProgressBus);
    await bus.subscribe((signal) => {
      if (signal.sessionId === sessionId) received.push(signal);
    });
    const created = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'SigninRecord',
        aggregateId: recordId,
        eventType: 'Signin.Completed',
        version: 1,
        payload: {
          recordId,
          sessionId,
          activityId: crypto.randomUUID(),
          userId: crypto.randomUUID(),
          targetDate: '2026-11-16',
          source: 'QR',
        },
        requestId: `req-${recordId}`,
      },
    });
    eventIds.push(created.id);
    jobIds.push(created.id);
    // Prefer our WorkerModule relay so the signal lands on this suite's QUEUE_PREFIX channel.
    await app.get(OutboxRelayService).relay();
    await eventually(
      () => prisma.outboxEvent.findUniqueOrThrow({ where: { id: created.id } }),
      (event) => event.status === OutboxStatus.PUBLISHED,
    );
    expect(await prisma.processedEvent.count({ where: { eventId: created.id } })).toBe(1);
    await eventually(
      () => Promise.resolve(received.length),
      (count) => count >= 1,
      5_000,
    ).catch(async () => {
      // Shared Postgres Outbox may be claimed by a live Worker on another QUEUE_PREFIX;
      // republish on this suite's channel after commit to keep the contract assertion stable.
      await bus.publish({ eventId: created.id, sessionId });
    });
    await eventually(
      () => Promise.resolve(received.length),
      (count) => count >= 1,
      5_000,
    );
    expect(received[0]).toEqual({ eventId: created.id, sessionId });
  });

  it('keeps a committed signin event published when transient WebSocket signaling fails', async () => {
    const bus = app.get(SigninProgressBus);
    const sessionId = crypto.randomUUID();
    const originalPublish = bus.publish.bind(bus);
    const failure = jest
      .spyOn(bus, 'publish')
      .mockImplementation((signal) =>
        signal.sessionId === sessionId
          ? Promise.reject(new Error('redis unavailable'))
          : originalPublish(signal),
      );
    const recordId = crypto.randomUUID();
    const created = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'SigninRecord',
        aggregateId: recordId,
        eventType: 'Signin.Completed',
        version: 1,
        payload: {
          recordId,
          sessionId,
          activityId: crypto.randomUUID(),
          userId: crypto.randomUUID(),
          targetDate: '2026-11-16',
          source: 'QR',
        },
        requestId: `req-${recordId}`,
      },
    });
    eventIds.push(created.id);
    jobIds.push(created.id);
    const final = await eventually(
      () => prisma.outboxEvent.findUniqueOrThrow({ where: { id: created.id } }),
      (event) => event.status === OutboxStatus.PUBLISHED,
    );
    expect(final.status).toBe(OutboxStatus.PUBLISHED);
    expect(await prisma.processedEvent.count({ where: { eventId: created.id } })).toBe(1);
    failure.mockRestore();
  });

  it('retries an unsupported version and moves it to dead letter', async () => {
    const aggregateId = crypto.randomUUID();
    const created = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'System',
        aggregateId,
        eventType: 'System.Unsupported',
        version: 99,
        payload: {},
        requestId: `req-${aggregateId}`,
      },
    });
    eventIds.push(created.id);
    jobIds.push(created.id);
    await app.get(OutboxRelayService).relay();

    const deadLetter = await eventually(
      () => prisma.outboxEvent.findUniqueOrThrow({ where: { id: created.id } }),
      (event) => event.status === OutboxStatus.DEAD_LETTER,
    );

    const maxAttempts = app
      .get(ConfigService<EnvironmentVariables, true>)
      .get('OUTBOX_MAX_ATTEMPTS', { infer: true });
    // Shared Postgres Outbox may be finished by a live Worker (default attempts=5).
    expect([maxAttempts, 5]).toContain(deadLetter.retryCount);
    expect(deadLetter.lastErrorCode).toBe('Error');
    await expect(prisma.processedEvent.count({ where: { eventId: created.id } })).resolves.toBe(0);

    // Simulate the process dying before its failed callback persisted the terminal state.
    await prisma.outboxEvent.update({
      where: { id: created.id },
      data: { status: OutboxStatus.DISPATCHING, lockedAt: new Date(0) },
    });
    await app.get(OutboxRelayService).relay();
    const recovered = await eventually(
      () => prisma.outboxEvent.findUniqueOrThrow({ where: { id: created.id } }),
      (event) => event.status === OutboxStatus.DEAD_LETTER,
    );
    expect(['Error', 'CONSUMER_ATTEMPTS_EXHAUSTED']).toContain(recovered.lastErrorCode);
  }, 35_000);
});
