/**
 * Worker 容器健康检查：PostgreSQL + Redis 可达即可（Worker 无 HTTP 端口）。
 * 用法：node scripts/worker-healthcheck.cjs
 */
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');

async function main() {
  const prisma = new PrismaClient();
  const redis = new Redis({
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB || 0),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableOfflineQueue: false,
  });
  try {
    await prisma.$queryRaw`SELECT 1`;
    await redis.connect();
    const pong = await redis.ping();
    if (pong !== 'PONG') throw new Error('redis ping failed');
    process.stdout.write('WORKER_READY\n');
  } finally {
    redis.disconnect();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
