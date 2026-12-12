import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { DailyFactService } from '../../src/modules/statistics/daily-fact.service';
import { projectActivityUser } from '../../src/modules/statistics/aggregate.projector';

async function main() {
  const db = new PrismaClient();
  const facts = new DailyFactService();
  let cursor: string | undefined;
  let rebuilt = 0;
  try {
    for (;;) {
      const members = await db.activityMember.findMany({
        where: {
          status: { not: 'PENDING' },
          activity: { type: 'CHECKIN', status: { in: ['PUBLISHED', 'ENDED', 'ARCHIVED'] } },
        },
        orderBy: { id: 'asc' },
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!members.length) break;
      for (const member of members) {
        await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${member.userId}::uuid FOR UPDATE`;
            await facts.sync(tx, member.activityId, member.userId, new Date());
            await projectActivityUser(tx, member.activityId, member.userId);
          },
          { timeout: 60_000 },
        );
        rebuilt++;
      }
      cursor = members.at(-1)!.id;
    }
    process.stdout.write(`Rebuilt aggregate statistics for ${rebuilt} activity members.\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
