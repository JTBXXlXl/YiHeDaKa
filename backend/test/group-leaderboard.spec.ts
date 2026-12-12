import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupLeaderboardService } from '../src/modules/group/group-leaderboard.service';
import { SliceLeaderboardMetric } from '../src/modules/group/group-leaderboard.dto';
import { PrismaService } from '../src/database/prisma.service';

describe('M10-BE-03 leaderboard input and access policy', () => {
  const db = {
    group: { findUnique: jest.fn() },
    groupMember: { findUnique: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const service = new GroupLeaderboardService(db as unknown as PrismaService, avatars);
  beforeEach(() => {
    jest.clearAllMocks();
    db.group.findUnique.mockResolvedValue({ id: 'group', status: 'ACTIVE' });
    db.groupMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    db.$queryRaw.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
  });
  const list = (metric: SliceLeaderboardMetric, period: string) =>
    service.list('user', 'group', { metric, period });

  it('rejects a week/month mismatch and an impossible ISO week', async () => {
    await expect(list(SliceLeaderboardMetric.WEEKLY_CHECKIN, '2026-11')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(list(SliceLeaderboardMetric.MONTHLY_CHECKIN, '2026-W47')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, '2026-W54')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('requires an active group membership and rejects dissolved groups', async () => {
    db.groupMember.findUnique.mockResolvedValue({ status: 'LEFT' });
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, '2026-11')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    db.group.findUnique.mockResolvedValue({ id: 'group', status: 'DISSOLVED' });
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, '2026-11')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    db.group.findUnique.mockResolvedValue(null);
    await expect(list(SliceLeaderboardMetric.BOOK_COUNT, '2026-11')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('returns an empty page with stable projected fields', async () => {
    const page = await list(SliceLeaderboardMetric.BOOK_COUNT, '2026-11');
    expect(page).toMatchObject({
      metricVersion: 1,
      periodType: 'MONTH',
      period: '2026-11',
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
  });
});
