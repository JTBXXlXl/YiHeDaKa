import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { OutboxStatus, Prisma } from '@prisma/client';
import type { Job } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';
import { DOMAIN_EVENTS_CONSUMER, DOMAIN_EVENTS_QUEUE } from '../queue/queue.constants';
import { EventHandlerRegistry } from './event-handler.registry';
import type { QueuedDomainEvent } from './outbox.types';
import { SigninProgressBus } from '../../modules/checkin/signin-progress.bus';

@Processor(DOMAIN_EVENTS_QUEUE)
export class DomainEventProcessor extends WorkerHost {
  private readonly logger = new Logger(DomainEventProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly handlers: EventHandlerRegistry,
    private readonly signinProgressBus: SigninProgressBus,
  ) {
    super();
  }

  async process(job: Job<QueuedDomainEvent>): Promise<{ duplicate: boolean }> {
    const event = job.data;
    this.logger.debug({
      event: 'domain_event_processing',
      eventId: event.eventId,
      eventType: event.eventType,
      version: event.version,
      jobId: job.id,
      attempt: job.attemptsMade + 1,
    });
    const alreadyProcessed = await this.prisma.processedEvent.findUnique({
      where: {
        eventId_consumer: { eventId: event.eventId, consumer: DOMAIN_EVENTS_CONSUMER },
      },
    });

    if (alreadyProcessed) {
      await this.markPublished(event.eventId);
      await this.publishSigninProgress(event);
      this.logger.debug({
        event: 'domain_event_duplicate_skipped',
        eventId: event.eventId,
        jobId: job.id,
      });
      return { duplicate: true };
    }

    await this.prisma.$transaction(
      async (transaction) => {
        await transaction.processedEvent.create({
          data: { eventId: event.eventId, consumer: DOMAIN_EVENTS_CONSUMER },
        });
        await this.handlers.dispatch(event, transaction);
        await transaction.outboxEvent.update({
          where: { id: event.eventId },
          data: {
            status: OutboxStatus.PUBLISHED,
            processedAt: new Date(),
            lockedAt: null,
            lastErrorCode: null,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 60_000 },
    );

    this.logger.debug({
      event: 'domain_event_processed',
      eventId: event.eventId,
      eventType: event.eventType,
      version: event.version,
      jobId: job.id,
    });

    await this.publishSigninProgress(event);

    return { duplicate: false };
  }

  private async publishSigninProgress(event: QueuedDomainEvent): Promise<void> {
    if (event.eventType !== 'Signin.Completed' && event.eventType !== 'Signin.SessionClosed')
      return;
    const payload = event.payload;
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      typeof payload.sessionId !== 'string'
    )
      return;
    try {
      await this.signinProgressBus.publish({
        eventId: event.eventId,
        sessionId: payload.sessionId,
      });
    } catch (error) {
      // WebSocket is an acceleration channel. The committed PostgreSQL rows remain
      // authoritative and the authenticated polling endpoint recovers missed signals.
      this.logger.warn({
        event: 'signin_progress_publish_failed',
        eventId: event.eventId,
        errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
      });
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<QueuedDomainEvent> | undefined, error: Error): Promise<void> {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    const exhausted = job.attemptsMade >= maxAttempts;
    // Tests or concurrent cleanup may delete the row before failure handling runs;
    // updateMany avoids throwing P2025 and crashing the whole worker process.
    if (!exhausted) {
      const updated = await this.prisma.outboxEvent.updateMany({
        where: { id: job.data.eventId, status: { not: OutboxStatus.PUBLISHED } },
        data: {
          retryCount: job.attemptsMade,
          lastErrorCode: error.name.slice(0, 100),
        },
      });
      if (!updated.count) return;
      this.logger.warn({
        event: 'domain_event_retry_scheduled',
        eventId: job.data.eventId,
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        maxAttempts,
        errorCode: error.name,
        rowUpdated: updated.count > 0,
      });
      return;
    }
    const updated = await this.prisma.outboxEvent.updateMany({
      where: { id: job.data.eventId, status: { not: OutboxStatus.PUBLISHED } },
      data: {
        status: OutboxStatus.DEAD_LETTER,
        retryCount: job.attemptsMade,
        nextAttemptAt: new Date(Date.now() + 5000),
        lockedAt: null,
        lastErrorCode: error.name.slice(0, 100),
      },
    });
    if (!updated.count) return;
    this.logger.error({
      event: 'domain_event_dead_lettered',
      eventId: job.data.eventId,
      attemptsMade: job.attemptsMade,
      errorCode: error.name,
      rowUpdated: updated.count > 0,
    });
  }

  private async markPublished(eventId: string): Promise<void> {
    await this.prisma.outboxEvent.updateMany({
      where: { id: eventId, status: { not: OutboxStatus.PUBLISHED } },
      data: {
        status: OutboxStatus.PUBLISHED,
        processedAt: new Date(),
        lockedAt: null,
        lastErrorCode: null,
      },
    });
  }
}
