import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { HistoryScope } from '../src/modules/checkin/checkin-history.dto';

describe('check-in history media in live safety mode', () => {
  const authorId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  const fileId = '33333333-3333-4333-8333-333333333333';
  const file = {
    id: fileId,
    ownerId: authorId,
    category: 'IMAGE',
    status: 'BOUND',
    deletedAt: null as Date | null,
    auditStatus: 'PASSED',
    objectKey: 'sealed/photo.png',
    etag: 'etag-1',
    originalName: 'photo.png',
    filenameWechatPassedAt: null as Date | null,
    mimeType: 'image/png',
    sizeBytes: 100n,
    videoDurationMs: null,
    videoProcessing: null,
    wechatReview: null as null | { state: string; objectKey: string; etag: string },
  };

  function setup(review: typeof file.wechatReview, overrides: Partial<typeof file> = {}) {
    const version = {
      id: fileId,
      versionNo: 1,
      changeType: 'CREATE',
      changeReason: null,
      createdAt: new Date(),
      contentText: '打卡正文',
      title: '标题',
      bookId: null,
      bookTitle: null,
      location: null,
      files: [{ fileId, file: { ...file, ...overrides, wechatReview: review } }],
    };
    const row = {
      id: fileId,
      activityId: fileId,
      activity: { ownerId: authorId, title: '任务', groupId: null },
      userId: authorId,
      targetDate: new Date('2026-11-25T00:00:00Z'),
      submittedAt: new Date(),
      status: 'VALID',
      currentVersion: 1,
      versions: [version],
    };
    const db = {
      checkinSubmission: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([row]),
      },
      checkinSubmissionVersion: { findUnique: jest.fn().mockResolvedValue(version) },
      $transaction: (values: Promise<unknown>[]) => Promise.all(values),
    };
    const service = new CheckinHistoryService(
      db as unknown as PrismaService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    jest.spyOn(service as never, 'findReadable' as never).mockResolvedValue(row as never);
    return service;
  }

  const query = { scope: HistoryScope.VISIBLE, page: 1, pageSize: 20 };

  it('hides a legacy image from another viewer’s history thumbnail', async () => {
    const result = await setup(null).day(viewerId, '2026-11-25', query);
    expect(result.items[0]).toMatchObject({ fileCount: 0, thumbnailFileId: null });
  });

  it('shows an image after a matching WeChat pass', async () => {
    const result = await setup({ state: 'PASSED', objectKey: file.objectKey, etag: file.etag }).day(
      viewerId,
      '2026-11-25',
      query,
    );
    expect(result.items[0]).toMatchObject({ fileCount: 1, thumbnailFileId: fileId });
  });

  it('shows a fixed name to another reader after media review passes', async () => {
    const result = await setup({ state: 'PASSED', objectKey: file.objectKey, etag: file.etag }).detail(
      viewerId,
      fileId,
    );
    expect(result.version.files).toEqual([
      expect.objectContaining({ id: fileId, originalName: '图片附件' }),
    ]);
  });

  it('hides a deleted image even from its author', async () => {
    const result = await setup(
      { state: 'PASSED', objectKey: file.objectKey, etag: file.etag },
      { deletedAt: new Date(), status: 'DELETING' },
    ).day(authorId, '2026-11-25', query);
    expect(result.items[0]).toMatchObject({ fileCount: 0, thumbnailFileId: null });
  });
});
