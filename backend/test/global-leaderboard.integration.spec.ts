import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { PrismaService } from '../src/database/prisma.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GlobalLeaderboardService } from '../src/modules/statistics/global-leaderboard.service';
import { SliceLeaderboardMetric } from '../src/modules/group/group-leaderboard.dto';

describe('M10-BE-04 opt-in global leaderboard against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const service = new GlobalLeaderboardService(client, new AuditService(client), avatars);
  const users = Array.from({ length: 5 }, () => randomUUID());
  const [first, second, third, defaultOut, disabled] = users;
  // Use a dedicated period so persistent local leaderboard fixtures do not affect ranks.
  const month = '2040-01',
    week = '2040-W02';

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: users.map((id) => ({
        id,
        openid: `global-rank-${id}`,
        nickname: `Reader-${id.slice(0, 5)}`,
        status: id === disabled ? 'DISABLED' : 'ACTIVE',
      })),
    });
    for (const [index, userId] of users.entries()) {
      const book = index < 2 ? 5 : index === 2 ? 2 : 99;
      const completed = index < 2 ? 3 : index === 2 ? 1 : 9;
      const duration = index < 2 ? '9007199254740993' : index === 2 ? '3200' : '9999999999999999';
      for (const [table, column, value] of [
        ['user_weekly_reading_stats', 'week_start', '2040-01-09'],
        ['user_monthly_reading_stats', 'stat_month', '2040-01-01'],
      ] as const)
        await db.$executeRawUnsafe(
          `INSERT INTO ${table}(user_id,${column},completed_days,leaderboard_completed_days,book_count,recording_duration_ms) VALUES ($1::uuid,$2::date,$3,$3,$4,$5::bigint)`,
          userId,
          value,
          completed,
          book,
          duration,
        );
    }
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.$executeRaw`DELETE FROM global_leaderboard_participation WHERE user_id IN (${first}::uuid,${second}::uuid,${third}::uuid,${defaultOut}::uuid,${disabled}::uuid)`;
    await db.$executeRaw`DELETE FROM user_weekly_reading_stats WHERE user_id IN (${first}::uuid,${second}::uuid,${third}::uuid,${defaultOut}::uuid,${disabled}::uuid)`;
    await db.$executeRaw`DELETE FROM user_monthly_reading_stats WHERE user_id IN (${first}::uuid,${second}::uuid,${third}::uuid,${defaultOut}::uuid,${disabled}::uuid)`;
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('requires active opt-in, ranks ties across pages and serializes large duration', async () => {
    expect(await service.participation(defaultOut)).toEqual({ enabled: false });
    await Promise.all([
      service.setParticipation(first, true, 'concurrent-first'),
      service.setParticipation(first, true, 'concurrent-retry'),
    ]);
    for (const id of [second, third, disabled])
      await service.setParticipation(id, true, `req-${id}`);
    await service.setParticipation(first, true, 'retry-same-state');
    expect(
      await db.auditLog.count({ where: { actorId: first, action: 'GLOBAL_LEADERBOARD_OPTED_IN' } }),
    ).toBe(1);
    const query = {
      metric: SliceLeaderboardMetric.BOOK_COUNT,
      period: month,
      page: 1,
      pageSize: 2,
    };
    const top = await service.list(query);
    expect(top.scope).toBe('GLOBAL');
    expect(top.total).toBe(3);
    expect(top.items.map((item) => [item.rank, item.value, item.tied])).toEqual([
      [1, 5, true],
      [1, 5, true],
    ]);
    const next = await service.list({ ...query, page: 2 });
    expect(next.items.map((item) => [item.rank, item.value])).toEqual([[3, 2]]);
    const days = await service.list({
      metric: SliceLeaderboardMetric.WEEKLY_CHECKIN,
      period: week,
    });
    expect(days.items.map((item) => item.value)).toEqual([3, 3, 1]);
    const duration = await service.list({
      metric: SliceLeaderboardMetric.RECORDING_DURATION,
      period: month,
    });
    expect(duration.items[0].value).toBe('9007199254740993');
    expect(duration.items.every((item) => !('phone' in item || 'contentText' in item))).toBe(true);
    await service.setParticipation(second, false, 'opt-out');
    const after = await service.list(query);
    expect(after.items.map((item) => [item.rank, item.value])).toEqual([
      [1, 5],
      [2, 2],
    ]);
    expect(await service.participation(second)).toEqual({ enabled: false });
  });
});
