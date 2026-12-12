import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/database/prisma.service';
import { CompletionLeaderboardCalibrationService } from '../../src/modules/statistics/completion-leaderboard-calibration.service';

async function main() {
  const [groupId, from, to] = process.argv.slice(2);
  if (!groupId || !from || !to)
    throw new Error(
      'Usage: npm run statistics:completion:leaderboard:rebuild -- <groupId> <from YYYY-MM-DD> <to YYYY-MM-DD>',
    );
  const db = new PrismaClient();
  await db.$connect();
  try {
    const result = await new CompletionLeaderboardCalibrationService(
      db as unknown as PrismaService,
    ).rebuild(groupId, from, to);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await db.$disconnect();
  }
}
void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
