import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('check-in feed media in live safety mode', () => {
  const activityId = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const viewerId = '33333333-3333-4333-8333-333333333333';
  const file = {
    category: 'IMAGE',
    status: 'BOUND',
    deletedAt: null as Date | null,
    auditStatus: 'PASSED',
    objectKey: 'sealed/photo.png',
    etag: 'etag-1',
    wechatReview: null as null | { state: string; objectKey: string; etag: string },
  };

  function setup(
    review: typeof file.wechatReview,
    overrides: Partial<typeof file> = {},
    hidden = false,
  ) {
    const row = {
      id: '44444444-4444-4444-8444-444444444444',
      userId: ownerId,
      user: { nickname: '作者', avatarUrl: null },
      targetDate: new Date('2026-11-25T00:00:00Z'),
      submittedAt: new Date('2026-11-25T02:00:00Z'),
      versions: [
        {
          title: '打卡',
          contentText: '',
          files: [{ file: { ...file, ...overrides, wechatReview: review } }],
        },
      ],
    };
    const db = {
      activity: {
        findUnique: jest.fn().mockResolvedValue({
          id: activityId,
          type: 'CHECKIN',
          ownerId,
          title: '任务',
          timezone: 'Asia/Shanghai',
          group: null,
          rule: { allowViewOthers: true },
          members: [{ status: 'ACTIVE' }],
        }),
      },
      checkinSubmission: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([row]),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce(hidden ? [{ id: row.id }] : [])
        .mockResolvedValue([]),
      $transaction: (values: Promise<unknown>[]) => Promise.all(values),
    };
    return new CheckinFeedService(
      db as unknown as PrismaService,
      { presentMany: () => Promise.resolve([null]) } as unknown as AvatarUrlPresenter,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
  }

  it('hides legacy media from another user', async () => {
    const result = await setup(null).list(activityId, viewerId, { page: 1, pageSize: 20 }, false);
    expect(result.items[0]?.mediaTypes).toEqual([]);
  });

  it('shows media only after a matching WeChat pass', async () => {
    const review = { state: 'PASSED', objectKey: file.objectKey, etag: file.etag };
    const result = await setup(review).list(activityId, viewerId, { page: 1, pageSize: 20 }, false);
    expect(result.items[0]?.mediaTypes).toEqual(['IMAGE']);
  });

  it('shows the author their pending media without exposing it to another user', async () => {
    const pending = { auditStatus: 'PENDING' };
    const author = await setup(null, pending).list(
      activityId,
      ownerId,
      { page: 1, pageSize: 20 },
      false,
    );
    const other = await setup(null, pending).list(
      activityId,
      viewerId,
      { page: 1, pageSize: 20 },
      false,
    );
    expect(author.items[0]?.mediaTypes).toEqual(['IMAGE']);
    expect(other.items[0]?.mediaTypes).toEqual([]);
  });

  it('hides rejected media from its author', async () => {
    const result = await setup(null, { auditStatus: 'REJECTED' }).list(
      activityId,
      ownerId,
      { page: 1, pageSize: 20 },
      false,
    );
    expect(result.items[0]?.mediaTypes).toEqual([]);
  });

  it('does not show media types on a blocked entry', async () => {
    const result = await setup(null, { auditStatus: 'PENDING' }, true).list(
      activityId,
      ownerId,
      { page: 1, pageSize: 20 },
      false,
    );
    expect(result.items[0]?.title).toBe('已屏蔽');
    expect(result.items[0]?.mediaTypes).toEqual([]);
  });

  it('hides media type after the approved file enters deletion', async () => {
    const review = { state: 'PASSED', objectKey: file.objectKey, etag: file.etag };
    const result = await setup(review, { deletedAt: new Date() }).list(
      activityId,
      viewerId,
      { page: 1, pageSize: 20 },
      false,
    );
    expect(result.items[0]?.mediaTypes).toEqual([]);
  });
});
