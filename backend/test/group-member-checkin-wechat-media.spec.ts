import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { GroupMemberCheckinService } from '../src/modules/group/group-member-checkin.service';

describe('member check-in summary in live safety mode', () => {
  const file = {
    id: '11111111-1111-4111-8111-111111111111',
    ownerId: 'member',
    category: 'AUDIO',
    status: 'BOUND',
    deletedAt: null as Date | null,
    auditStatus: 'PASSED',
    audioDurationMs: 1000,
    objectKey: 'sealed/audio.m4a',
    etag: 'etag-1',
    originalName: 'audio.m4a',
    filenameWechatPassedAt: null as Date | null,
    mimeType: 'audio/mp4',
    sizeBytes: 100n,
    wechatReview: null as null | { state: string; objectKey: string; etag: string },
  };

  function setup(review: typeof file.wechatReview, overrides: Partial<typeof file> = {}) {
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest
          .fn()
          .mockImplementation(({ where }: { where: { groupId_userId: { userId: string } } }) =>
            Promise.resolve(
              where.groupId_userId.userId === 'owner'
                ? { status: 'ACTIVE', role: 'OWNER' }
                : { joinedAt: new Date(0), leftAt: null },
            ),
          ),
      },
      checkinSubmission: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'submission',
          userId: 'member',
          submittedAt: new Date(),
          targetDate: new Date(),
          status: 'VALID',
          currentVersion: 1,
          activity: { id: 'activity', title: '任务', groupId: 'group', ownerId: 'owner' },
          versions: [
            {
              contentText: '正文',
              bookId: null,
              bookTitle: null,
              location: null,
              files: [{ file: { ...file, ...overrides, wechatReview: review } }],
            },
          ],
        }),
      },
    };
    return new GroupMemberCheckinService(
      db as unknown as PrismaService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
  }

  it('hides a legacy manually passed recording from the manager detail', async () => {
    const result = await setup(null).detail('owner', 'group', 'submission');
    expect(result).toMatchObject({ recordingCount: 0, audioAvailable: false, audios: [] });
  });

  it('shows a recording after a matching WeChat pass', async () => {
    const result = await setup({
      state: 'PASSED',
      objectKey: file.objectKey,
      etag: file.etag,
    }).detail('owner', 'group', 'submission');
    expect(result).toMatchObject({ recordingCount: 1, audioAvailable: true });
    expect(result.audios).toHaveLength(1);
  });

  it('shows an approved historical image with a fixed filename', async () => {
    const result = await setup(
      { state: 'PASSED', objectKey: file.objectKey, etag: file.etag },
      { category: 'IMAGE', originalName: '历史用户原名.png' },
    ).detail('owner', 'group', 'submission');
    expect(result.files).toEqual([expect.objectContaining({ originalName: '图片附件' })]);
  });

  it.each([
    ['deleted', { deletedAt: new Date() }],
    ['unbound', { status: 'UPLOADED' }],
  ])('hides a WeChat approved image once it is %s', async (_case, overrides) => {
    const result = await setup(
      { state: 'PASSED', objectKey: file.objectKey, etag: file.etag },
      { category: 'IMAGE', ...overrides },
    ).detail('owner', 'group', 'submission');
    expect(result.files).toEqual([]);
  });
});
