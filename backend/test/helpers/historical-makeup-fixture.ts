import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { DailyFactService } from '../../src/modules/statistics/daily-fact.service';

/** Imported historical data for projection compatibility; never a current write path. */
export function historicalMakeup(db: PrismaClient, requestId: string) {
  return db.$transaction(async (tx) => {
    const request = await tx.makeupRequest.findUniqueOrThrow({ where: { id: requestId } });
    const row = await tx.checkinSubmission.create({
      data: {
        activityId: request.activityId,
        userId: request.userId,
        targetDate: request.targetDate,
        submittedAt: new Date(),
        idempotencyKey: `import-${randomUUID()}`,
        requestHash: '0'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '历史补卡',
            contentText: '历史补卡内容',
            changeType: 'CREATE',
            createdBy: request.userId,
          },
        },
      },
    });
    await tx.makeupRequest.update({ where: { id: requestId }, data: { status: 'COMPLETED' } });
    await tx.makeupRecord.create({
      data: {
        requestId,
        submissionId: row.id,
        targetDate: request.targetDate,
        actualSubmittedAt: row.submittedAt,
        countForStreak: request.countForStreak,
        countForLeaderboard: request.countForLeaderboard,
      },
    });
    await new DailyFactService().sync(tx, row.activityId, row.userId, row.targetDate);
    return row;
  });
}
