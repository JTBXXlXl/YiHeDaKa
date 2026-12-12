/** Read-only Outbox and BullMQ inventory. Load environment with node --env-file. */
const { PrismaClient } = require('@prisma/client');
const { Queue } = require('bullmq');

const required = ['DATABASE_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_DB', 'QUEUE_PREFIX'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is required`);
}

const db = new PrismaClient();
const queueNames = ['domain-events', 'notifications', 'exports', 'statistics-calibration'];
const connection = {
  host: process.env.REDIS_HOST,
  port: Number(process.env.REDIS_PORT),
  db: Number(process.env.REDIS_DB),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
  connectTimeout: 3000,
};
const queues = queueNames.map(
  (name) => new Queue(name, { prefix: process.env.QUEUE_PREFIX, connection }),
);

async function main() {
  const lockTimeoutMs = Number(process.env.OUTBOX_LOCK_TIMEOUT_MS || 60000);
  if (!Number.isSafeInteger(lockTimeoutMs) || lockTimeoutMs < 1)
    throw new Error('OUTBOX_LOCK_TIMEOUT_MS must be a positive integer');
  const [database] = await db.$queryRaw`SELECT current_database() AS name`;
  const rows = await db.$queryRaw`
    SELECT status::text AS status, count(*)::int AS total,
           min(created_at) AS oldest
    FROM outbox_events
    WHERE status IN ('PENDING', 'FAILED', 'DISPATCHING', 'DEAD_LETTER')
    GROUP BY status ORDER BY status`;
  const [overdue] = await db.$queryRaw`
    SELECT count(*)::int AS total FROM outbox_events
    WHERE status = 'DISPATCHING'
      AND locked_at < NOW() - (${lockTimeoutMs} * INTERVAL '1 millisecond')`;
  const observedAt = new Date();
  const queueDepth = {};
  for (const queue of queues) {
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    queueDepth[queue.name] = counts;
  }
  process.stdout.write(
    `${JSON.stringify(
      {
        observedAt: observedAt.toISOString(),
        database: database.name,
        outbox: rows.map((row) => ({
          status: row.status,
          total: row.total,
          oldestAgeSeconds: row.oldest
            ? Math.max(0, Math.round((observedAt - new Date(row.oldest)) / 1000))
            : null,
        })),
        dispatchingOverLease: overdue.total,
        queues: queueDepth,
      },
      null,
      2,
    )}\n`,
  );
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'unknown error'}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([...queues.map((queue) => queue.close()), db.$disconnect()]);
  });
