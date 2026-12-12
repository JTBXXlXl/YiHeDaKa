import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupLeaderboardService } from '../src/modules/group/group-leaderboard.service';
import { SliceLeaderboardMetric } from '../src/modules/group/group-leaderboard.dto';
import { PrismaService } from '../src/database/prisma.service';

describe('M10-BE-03 projected group leaderboard against PostgreSQL', () => {
  const db = new PrismaClient();
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const service = new GroupLeaderboardService(db as unknown as PrismaService, avatars);
  const groupId = randomUUID();
  const users = Array.from({ length: 5 }, () => randomUUID());
  const owner = users[0],
    inactive = users[4];
  const week = '2026-W47',
    month = '2026-11';
  const list = (metric: SliceLeaderboardMetric, period: string, page = 1, pageSize = 20) =>
    service.list(owner, groupId, { metric, period, page, pageSize });

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({ data: users.map((id) => ({ id, openid: `projected-rank-${id}` })) });
    await db.group.create({ data: { id: groupId, ownerId: owner, name: '排行测试群' } });
    await db.groupMember.createMany({
      data: users.map((userId) => ({
        groupId,
        userId,
        status: userId === inactive ? 'LEFT' : 'ACTIVE',
        role: userId === owner ? 'OWNER' : 'MEMBER',
      })),
    });
    for (const [index, userId] of users.entries()) {
      const bookCount = index === 1 || index === 2 ? 5 : index === 3 ? 2 : index === 4 ? 99 : 0;
      const completedDays = index === 1 || index === 2 ? 2 : index === 3 ? 1 : index === 4 ? 7 : 0;
      const recordingCount =
        index === 1 ? 4 : index === 2 ? 3 : index === 3 ? 1 : index === 4 ? 99 : 0;
      const duration =
        index === 1 || index === 2
          ? '9007199254740993'
          : index === 3
            ? '1200'
            : index === 4
              ? '9999999999999999'
              : '0';
      for (const [table, column, period] of [
        ['user_group_weekly_stats', 'week_start', '2026-11-16'],
        ['user_group_monthly_stats', 'stat_month', '2026-11-01'],
      ] as const) {
        await db.$executeRawUnsafe(
          `INSERT INTO ${table}(group_id,user_id,${column},completed_days,leaderboard_completed_days,book_count,recording_count,recording_duration_ms) VALUES ($1::uuid,$2::uuid,$3::date,$4,$4,$5,$6,$7::bigint)`,
          groupId,
          userId,
          period,
          completedDays,
          bookCount,
          recordingCount,
          duration,
        );
      }
    }
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM user_group_weekly_stats WHERE group_id=${groupId}::uuid`;
    await db.$executeRaw`DELETE FROM user_group_monthly_stats WHERE group_id=${groupId}::uuid`;
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('serves week and month metrics from projection with competition ranks across pages', async () => {
    const first = await list(SliceLeaderboardMetric.BOOK_COUNT, week, 1, 2);
    expect(first.total).toBe(3);
    expect(first.items.map((item) => [item.rank, item.value, item.tied])).toEqual([
      [1, 5, true],
      [1, 5, true],
    ]);
    const second = await list(SliceLeaderboardMetric.BOOK_COUNT, week, 2, 2);
    expect(second.items.map((item) => [item.rank, item.value, item.tied])).toEqual([[3, 2, false]]);
    const recordings = await list(SliceLeaderboardMetric.RECORDING_COUNT, month);
    expect(recordings.items.map((item) => item.value)).toEqual([4, 3, 1]);
    expect(recordings.periodType).toBe('MONTH');
    const duration = await list(SliceLeaderboardMetric.RECORDING_DURATION, month);
    expect(duration.items.map((item) => [item.rank, item.value])).toEqual([
      [1, '9007199254740993'],
      [1, '9007199254740993'],
      [3, '1200'],
    ]);
  });

  it('enforces group access and rejects period mismatches', async () => {
    await expect(
      service.list(inactive, groupId, { metric: SliceLeaderboardMetric.BOOK_COUNT, period: month }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(list(SliceLeaderboardMetric.WEEKLY_CHECKIN, month)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, '2026-W54')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await db.group.update({ where: { id: groupId }, data: { status: 'DISSOLVED' } });
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, month)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
