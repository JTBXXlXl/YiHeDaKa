import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { projectGroupInviteReview } from '../../src/modules/invite/invite-analytics.projector';

async function main() {
  const db = new PrismaClient();
  let cursor: string | undefined;
  let projected = 0;
  try {
    for (;;) {
      const rows = await db.outboxEvent.findMany({
        where: { eventType: { in: ['Group.JoinApproved', 'Group.JoinRejected'] }, version: 1 },
        orderBy: { id: 'asc' },
        take: 200,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!rows.length) break;
      for (const row of rows) {
        await db.$transaction((tx) =>
          projectGroupInviteReview(
            {
              eventId: row.id,
              aggregateType: row.aggregateType,
              aggregateId: row.aggregateId,
              eventType: row.eventType,
              version: row.version,
              payload: row.payload,
              requestId: row.requestId,
              occurredAt: row.createdAt.toISOString(),
            },
            tx,
          ),
        );
        projected++;
      }
      cursor = rows.at(-1)!.id;
    }
    process.stdout.write(`Replayed ${projected} group review events.\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
