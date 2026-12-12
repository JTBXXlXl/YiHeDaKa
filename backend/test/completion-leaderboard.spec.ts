import { CompletionLeaderboardService } from '../src/modules/group/completion-leaderboard.service';
import {
  CompletionLeaderboardMetric as Metric,
  CompletionLeaderboardPeriod as Period,
  CompletionLeaderboardScope as Scope,
} from '../src/modules/group/completion-leaderboard.dto';
import { PrismaService } from '../src/database/prisma.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

const stubAvatars = {
  presentMany: (values: Array<string | null>) => Promise.resolve(values),
} as AvatarUrlPresenter;

describe('M14-BE-03 completion leaderboard slice', () => {
  const groupId = '00000000-0000-4000-8000-000000000001';
  const a = '00000000-0000-4000-8000-000000000002';
  const b = '00000000-0000-4000-8000-000000000003';
  const c = '00000000-0000-4000-8000-000000000004';

  it('shows only rank and score to guests of a discoverable group', async () => {
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue({ id: groupId, status: 'ACTIVE', visibility: 'DISCOVERABLE', createdAt: new Date('2026-11-01') }) },
      groupMember: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ userId: a, joinedAt: new Date('2026-11-01'), user: { nickname: 'Private name', avatarUrl: 'private-avatar' } }]),
      },
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([]),
    };
    const result = await new CompletionLeaderboardService(db as unknown as PrismaService, stubAvatars).list(null, groupId, {
      scopeType: Scope.GROUP, metric: Metric.VALID_SUBMISSION_COUNT, periodType: Period.ALL, page: 1, pageSize: 20,
    });
    expect(result.items).toEqual([{ rank: 1, value: 0, tied: false, userId: '', nickname: 'Private name', avatarUrl: 'private-avatar', achievedAt: null }]);
    expect(db.groupMember.findUnique).not.toHaveBeenCalled();
    db.group.findUnique.mockResolvedValue({ id: groupId, status: 'ACTIVE', visibility: 'PRIVATE', createdAt: new Date('2026-11-01') });
    await expect(new CompletionLeaderboardService(db as unknown as PrismaService, stubAvatars).list(null, groupId, {
      scopeType: Scope.GROUP, metric: Metric.VALID_SUBMISSION_COUNT, periodType: Period.ALL, page: 1, pageSize: 20,
    })).rejects.toMatchObject({ status: 404 });
  });

  it('keeps zero-value active members and competition ranks', async () => {
    const db = {
      group: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: groupId, status: 'ACTIVE', createdAt: new Date('2026-11-01') }),
      },
      groupMember: {
        findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
        findMany: jest
          .fn()
          .mockResolvedValue(
            [a, b, c].map((userId) => ({
              userId,
              joinedAt: new Date('2026-11-01'),
              user: { nickname: userId, avatarUrl: null },
            })),
          ),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          {
            user_id: a,
            business_date: new Date('2026-11-18'),
            required: true,
            completed: true,
            leaderboard_eligible: true,
            streak_eligible: true,
            leaderboard_submission_count: 2,
            last_eligible_submission_at: new Date('2026-11-18T10:00:00Z'),
            daily_completed_at: new Date('2026-11-18T09:00:00Z'),
          },
          {
            user_id: b,
            business_date: new Date('2026-11-18'),
            required: true,
            completed: true,
            leaderboard_eligible: true,
            streak_eligible: true,
            leaderboard_submission_count: 2,
            last_eligible_submission_at: new Date('2026-11-18T08:00:00Z'),
            daily_completed_at: new Date('2026-11-18T07:00:00Z'),
          },
        ]),
    };
    const result = await new CompletionLeaderboardService(
      db as unknown as PrismaService,
      stubAvatars,
    ).list(
      a,
      groupId,
      {
        scopeType: Scope.GROUP,
        metric: Metric.VALID_SUBMISSION_COUNT,
        periodType: Period.DAY,
        period: '2026-11-18',
        page: 1,
        pageSize: 20,
      },
    );
    expect(result.metricVersion).toBe(2);
    expect(result.items.map((item) => [item.value, item.rank, item.tied])).toEqual([
      [2, 1, true],
      [2, 1, true],
      [0, 3, false],
    ]);
    expect(result.items.map((item) => item.userId)).toEqual([b, a, c]);
  });
});
