import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import type { PrismaService } from '../src/database/prisma.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('public group feed', () => {
  const groupId = '00000000-0000-4000-8000-000000000001';
  const avatars = { presentMany: (values: Array<string | null>) => Promise.resolve(values) } as AvatarUrlPresenter;

  it('allows only active discoverable groups and excludes hidden submissions', async () => {
    const group = { id: groupId, status: 'ACTIVE', visibility: 'DISCOVERABLE', members: [], completionRule: null };
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue(group) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'hidden-id' }]),
      checkinSubmission: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((promises: Promise<unknown>[]) => Promise.all(promises)),
    };
    const service = new CheckinFeedService(db as unknown as PrismaService, avatars);
    const result = await service.listByGroup(groupId, null, { page: 1, pageSize: 5 }, false);
    expect(result.items).toEqual([]);
    expect(db.checkinSubmission.count).toHaveBeenCalledWith({
      where: {
        status: 'VALID',
        activity: { groupId, type: 'CHECKIN', status: { in: ['PUBLISHED', 'ENDED'] } },
        AND: [
          { user: { groupMembers: { some: { groupId, status: 'ACTIVE' } } } },
          { id: { notIn: ['hidden-id'] } },
        ],
      },
    });
    db.group.findUnique.mockResolvedValue({ ...group, visibility: 'PRIVATE' });
    await expect(service.listByGroup(groupId, null, { page: 1, pageSize: 5 }, false)).rejects.toMatchObject({ status: 404 });
  });

  it('returns an author and title without member ID or body to a guest', async () => {
    const submittedAt = new Date('2026-11-25T02:00:00Z');
    const row = {
      id: 'submission-id', userId: 'member-id', submittedAt,
      targetDate: new Date('2026-11-25T00:00:00Z'),
      user: { nickname: '读书人', avatarUrl: 'avatar-id' },
      activity: { id: 'activity-id', title: '每日阅读' },
      versions: [{ title: '今日打卡', contentText: 'private body', files: [] }],
    };
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue({ id: groupId, status: 'ACTIVE', visibility: 'DISCOVERABLE', members: [], completionRule: null }) },
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([]),
      checkinSubmission: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([row]) },
      $transaction: jest.fn((promises: Promise<unknown>[]) => Promise.all(promises)),
    };
    const service = new CheckinFeedService(db as unknown as PrismaService, avatars);
    const result = await service.listByGroup(groupId, null, { page: 1, pageSize: 5 }, false);
    expect(result.items[0]).toMatchObject({
      id: 'submission-id', userId: '', nickname: '读书人', avatarUrl: 'avatar-id',
      title: '今日打卡', summaryText: '', mediaTypes: [],
    });
    expect(JSON.stringify(result)).not.toContain('private body');
    expect(JSON.stringify(result)).not.toContain('member-id');
  });
});
