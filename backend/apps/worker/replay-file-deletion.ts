import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { FileDeletionStatus, PrismaClient } from '@prisma/client';

const id = process.argv[2];
if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
  process.stderr.write('用法: npm run file:cleanup:replay -- <job-uuid>\n');
  process.exit(2);
}

async function main(): Promise<void> {
  const db = new PrismaClient();
  try {
    const replayed = await db.$transaction(async (tx) => {
      const updated = await tx.fileDeletionJob.updateMany({
        where: { id, status: FileDeletionStatus.DEAD_LETTER },
        data: {
          status: FileDeletionStatus.PENDING,
          attempts: 0,
          nextAttemptAt: new Date(),
          leaseUntil: null,
          lastErrorCode: null,
        },
      });
      if (updated.count !== 1) return false;
      const requestId = `file_replay_${randomUUID()}`;
      await tx.auditLog.create({
        data: {
          action: 'FILE_DELETION_REPLAYED',
          targetType: 'FileDeletionJob',
          targetId: id,
          requestId,
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'FileDeletionJob',
          aggregateId: id,
          eventType: 'File.DeletionReplayed',
          version: 1,
          payload: { jobId: id },
          requestId,
        },
      });
      return true;
    });
    process.stdout.write(replayed ? '已重新排队\n' : '未找到可重放的死信任务\n');
    if (!replayed) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.name : 'UNKNOWN_ERROR'}\n`);
  process.exitCode = 1;
});
