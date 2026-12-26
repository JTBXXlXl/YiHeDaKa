import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxStatus, Prisma, type Prisma as PrismaTypes } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { DOMAIN_EVENTS_CONSUMER, DOMAIN_EVENTS_QUEUE } from '../queue/queue.constants';
import type { QueuedDomainEvent } from './outbox.types';

interface ClaimedOutboxEvent {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  version: number;
  payload: PrismaTypes.JsonValue;
  request_id: string;
  retry_count: number;
  created_at: Date;
}

@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayService.name);
  private running = false;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @InjectQueue(DOMAIN_EVENTS_QUEUE) private readonly queue: Queue<QueuedDomainEvent>,
  ) {}

  onModuleInit(): void {
    const pollIntervalMs = this.config.get('OUTBOX_POLL_INTERVAL_MS', { infer: true });
    this.timer = setInterval(() => void this.tick(), pollIntervalMs);
    void this.tick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      await this.relay();
    } catch (error) {
      this.logger.error({
        event: 'outbox_relay_failed',
        errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
      });
    }
  }

  async relay(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const events = await this.claim();
      for (const event of events) {
        await this.publish(event);
      }
    } finally {
      this.running = false;
    }
  }

  private async claim(): Promise<ClaimedOutboxEvent[]> {
    const batchSize = this.config.get('OUTBOX_BATCH_SIZE', { infer: true });
    const lockTimeoutMs = this.config.get('OUTBOX_LOCK_TIMEOUT_MS', { infer: true });

    return this.prisma.$queryRaw<ClaimedOutboxEvent[]>(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM outbox_events
        WHERE (
          status IN ('PENDING', 'FAILED')
          AND next_attempt_at <= NOW()
        ) OR (
          status = 'DISPATCHING'
          AND locked_at < NOW() - (${lockTimeoutMs} * INTERVAL '1 millisecond')
        )
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      )
      UPDATE outbox_events AS event
      SET status = 'DISPATCHING', locked_at = NOW(), updated_at = NOW()
      FROM candidates
      WHERE event.id = candidates.id
      RETURNING event.id, event.aggregate_type, event.aggregate_id, event.event_type,
                event.version, event.payload, event.request_id, event.retry_count,
                event.created_at
    `);
  }

  private async publish(event: ClaimedOutboxEvent): Promise<void> {
    const maxAttempts = this.config.get('OUTBOX_MAX_ATTEMPTS', { infer: true });
    const data: QueuedDomainEvent = {
      eventId: event.id,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      eventType: event.event_type,
      version: event.version,
      payload: event.payload,
      requestId: event.request_id,
      occurredAt: event.created_at.toISOString(),
    };

    try {
      // A crashed worker can leave the database lease behind while BullMQ has
      // already reached a terminal state for this stable job ID. Reconcile it
      // before add(), which otherwise silently returns the old job.
      const existing = await this.queue.getJob(event.id);
      if (existing) {
        const state = await existing.getState();
        if (state === 'failed') {
          const updated = await this.prisma.outboxEvent.updateMany({
            where: { id: event.id, status: { not: OutboxStatus.PUBLISHED } },
            data: {
              status: OutboxStatus.DEAD_LETTER,
              retryCount: Math.max(event.retry_count, existing.attemptsMade),
              lastErrorCode: 'CONSUMER_ATTEMPTS_EXHAUSTED',
              lockedAt: null,
            },
          });
          if (updated.count)
            this.logger.error({ event: 'domain_event_dead_letter_recovered', eventId: event.id });
          return;
        }
        if (state === 'completed') {
          const processed = await this.prisma.processedEvent.findUnique({
            where: {
              eventId_consumer: { eventId: event.id, consumer: DOMAIN_EVENTS_CONSUMER },
            },
          });
          if (processed) {
            await this.prisma.outboxEvent.update({
              where: { id: event.id },
              data: {
                status: OutboxStatus.PUBLISHED,
                processedAt: new Date(),
                lockedAt: null,
                lastErrorCode: null,
              },
            });
            return;
          }
          throw new Error('COMPLETED_JOB_WITHOUT_PROCESSED_EVENT');
        }
        // A live job retains ownership; the next lease recovery will check it again.
        return;
      }
      await this.queue.add(event.event_type, data, {
        jobId: event.id,
        attempts: maxAttempts,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { age: 86400, count: 10000 },
        removeOnFail: { age: 604800, count: 10000 },
      });
    } catch (error) {
      const errorCode = error instanceof Error ? error.name : 'QUEUE_PUBLISH_FAILED';
      const retryCount = event.retry_count + 1;
      const exhausted = retryCount >= maxAttempts;
      // PostgreSQL rechecks this condition after any concurrent row lock wait:
      // a late publish error cannot undo the consumer's committed success.
      const updated = await this.prisma.outboxEvent.updateMany({
        where: { id: event.id, status: { not: OutboxStatus.PUBLISHED } },
        data: {
          status: exhausted ? OutboxStatus.DEAD_LETTER : OutboxStatus.FAILED,
          retryCount,
          nextAttemptAt: new Date(Date.now() + this.retryDelayMs(retryCount)),
          lastErrorCode: errorCode.slice(0, 100),
          lockedAt: null,
        },
      });
      if (!updated.count) return;
      this.logger.error({
        event: exhausted ? 'outbox_publish_dead_lettered' : 'outbox_publish_failed',
        eventId: event.id,
        retryCount,
        maxAttempts,
        errorCode,
      });
    }
  }

  private retryDelayMs(retryCount: number): number {
    return Math.min(1000 * 2 ** Math.max(0, retryCount - 1), 60_000);
  }
}
