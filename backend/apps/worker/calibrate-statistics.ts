import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { StatisticsCalibrationService } from '../../src/modules/statistics/calibration.service';
import { PrismaService } from '../../src/database/prisma.service';

function argumentsForCalibration(args: string[]) {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      !['--activity-id', '--user-id', '--from', '--to'].includes(flag) ||
      !value ||
      values.has(flag)
    )
      throw new Error(
        'usage: statistics:calibrate -- --from YYYY-MM-DD --to YYYY-MM-DD [--activity-id UUID] [--user-id UUID]',
      );
    values.set(flag, value);
  }
  if (!values.has('--from') || !values.has('--to')) throw new Error('from and to are required');
  for (const flag of ['--activity-id', '--user-id'])
    if (
      values.has(flag) &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        values.get(flag)!,
      )
    )
      throw new Error(`${flag} must be UUID`);
  return {
    mode: 'MANUAL' as const,
    activityId: values.get('--activity-id'),
    userId: values.get('--user-id'),
    from: values.get('--from'),
    to: values.get('--to'),
  };
}

async function main() {
  const options = argumentsForCalibration(process.argv.slice(2));
  const db = new PrismaClient();
  try {
    await db.$connect();
    const result = await new StatisticsCalibrationService(db as unknown as PrismaService).calibrate(
      options,
    );
    process.stdout.write(
      `Calibration ${result.runKey}: checked=${result.pairsChecked} repaired=${result.repairedPairs} differences=${result.differences}\n`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
