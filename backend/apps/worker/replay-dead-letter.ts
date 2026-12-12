import 'dotenv/config';
import { OutboxStatus, PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { validateEnvironment } from '../../src/config/environment';
import { DOMAIN_EVENTS_QUEUE } from '../../src/infrastructure/queue/queue.constants';

function requireEventId(argv: string[]): string {
  const eventId = argv[2];
  if (
    !eventId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)
  ) {
    throw new Error('用法: npm run outbox:replay -- <eventId>');
  }
  return eventId;
}

async function main(): Promise<void> {
  const eventId = requireEventId(process.argv);
  const environment = validateEnvironment(process.env);
  const prisma = new PrismaClient();
  const queue = new Queue(DOMAIN_EVENTS_QUEUE, {
    prefix: environment.QUEUE_PREFIX,
    connection: {
      host: environment.REDIS_HOST,
      port: environment.REDIS_PORT,
      password: environment.REDIS_PASSWORD || undefined,
      db: environment.REDIS_DB,
      maxRetriesPerRequest: null,
    },
  });

  try {
    const event = await prisma.outboxEvent.findUnique({ where: { id: eventId } });
    if (!event) throw new Error(`Outbox 事件不存在: ${eventId}`);
    if (event.status !== OutboxStatus.DEAD_LETTER) {
      throw new Error(`仅允许重放 DEAD_LETTER 事件，当前状态: ${event.status}`);
    }

    const job = await queue.getJob(eventId);
    if (job && (await job.isFailed())) {
      await prisma.outboxEvent.update({
        where: { id: eventId },
        data: {
          status: OutboxStatus.DISPATCHING,
          retryCount: 0,
          nextAttemptAt: new Date(),
          lockedAt: new Date(),
          lastErrorCode: null,
        },
      });
      try {
        await job.retry('failed');
      } catch (error) {
        await prisma.outboxEvent.update({
          where: { id: eventId },
          data: { status: OutboxStatus.DEAD_LETTER, lockedAt: null },
        });
        throw error;
      }
      process.stdout.write(`已将失败任务重新入队: ${eventId}\n`);
      return;
    }

    if (job) await job.remove();
    await prisma.outboxEvent.update({
      where: { id: eventId },
      data: {
        status: OutboxStatus.PENDING,
        retryCount: 0,
        nextAttemptAt: new Date(),
        lockedAt: null,
        processedAt: null,
        lastErrorCode: null,
      },
    });
    process.stdout.write(`已重置事件，运行中的 Worker 将重新投递: ${eventId}\n`);
  } finally {
    await queue.close();
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '未知错误';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
