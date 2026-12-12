require('dotenv').config();
const { NestFactory } = require('@nestjs/core');
const { randomUUID } = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { ConfigService } = require('@nestjs/config');

(async () => {
  process.env.QUEUE_PREFIX = 'easyhe-test-' + randomUUID();
  process.env.OUTBOX_MAX_ATTEMPTS = '2';
  const { WorkerModule } = require('../dist/src/worker.module');
  const prisma = new PrismaClient();
  await prisma.$connect();
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: ['error', 'warn', 'log'],
  });
  const cfg = app.get(ConfigService);
  console.log('OUTBOX_MAX_ATTEMPTS', cfg.get('OUTBOX_MAX_ATTEMPTS'));
  console.log('QUEUE_PREFIX', cfg.get('QUEUE_PREFIX'));
  const { SigninProgressBus } = require('../dist/src/modules/checkin/signin-progress.bus');
  const bus = app.get(SigninProgressBus);
  const received = [];
  await bus.subscribe((s) => {
    console.log('GOT', s);
    received.push(s);
  });
  const direct = { eventId: randomUUID(), sessionId: randomUUID() };
  await bus.publish(direct);
  await new Promise((r) => setTimeout(r, 500));
  console.log('direct received', received.length);

  const sessionId = randomUUID();
  const recordId = randomUUID();
  const created = await prisma.outboxEvent.create({
    data: {
      aggregateType: 'SigninRecord',
      aggregateId: recordId,
      eventType: 'Signin.Completed',
      version: 1,
      payload: {
        recordId,
        sessionId,
        activityId: randomUUID(),
        userId: randomUUID(),
        targetDate: '2026-11-16',
        source: 'QR',
      },
      requestId: 'req-' + recordId,
    },
  });
  console.log('created', created.id);
  for (let i = 0; i < 40; i++) {
    const ev = await prisma.outboxEvent.findUnique({ where: { id: created.id } });
    if (ev.status === 'PUBLISHED' || ev.status === 'DEAD_LETTER' || ev.status === 'FAILED') {
      console.log(
        'status',
        ev.status,
        'retry',
        ev.retryCount,
        'err',
        ev.lastErrorCode,
        'received',
        received.length,
      );
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('final received', JSON.stringify(received));
  await app.close();
  await prisma.processedEvent.deleteMany({ where: { eventId: created.id } });
  await prisma.outboxEvent.deleteMany({ where: { id: created.id } });
  await prisma.$disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
