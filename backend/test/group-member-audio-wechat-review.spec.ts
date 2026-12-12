import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { GroupMemberAudioAccessService } from '../src/modules/group/group-member-audio-access.service';

describe('group member audio grant in live safety mode', () => {
  const groupId = '11111111-1111-4111-8111-111111111111';
  const actorId = '22222222-2222-4222-8222-222222222222';
  const ownerId = '33333333-3333-4333-8333-333333333333';
  const submissionId = '44444444-4444-4444-8444-444444444444';
  const fileId = '55555555-5555-4555-8555-555555555555';
  const activityId = '66666666-6666-4666-8666-666666666666';
  const objectKey = `sealed/${fileId}/uploads/${ownerId}/${activityId}/${fileId}.m4a`;
  const file = {
    id: fileId,
    category: 'AUDIO',
    ownerId,
    activityId,
    status: 'BOUND',
    deletedAt: null as Date | null,
    auditStatus: 'PASSED',
    audioDurationMs: 1000,
    objectKey,
    etag: 'etag-1',
    sizeBytes: 100n,
    mimeType: 'audio/mp4',
    wechatReview: null as null | { state: string; objectKey: string; etag: string },
    uploadSession: {
      id: fileId,
      ownerId,
      activityId,
      category: 'AUDIO',
      objectKey,
      status: 'UPLOADED',
    },
  };

  function setup(review: typeof file.wechatReview, overrides: Partial<typeof file> = {}) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ status: 'ACTIVE', role: 'OWNER' })
          .mockResolvedValueOnce({ joinedAt: new Date(0), leftAt: null }),
      },
      checkinSubmission: {
        findUnique: jest.fn().mockResolvedValue({
          userId: ownerId,
          activityId,
          submittedAt: new Date(),
          status: 'VALID',
          currentVersion: 1,
          activity: { groupId, type: 'CHECKIN' },
        }),
      },
      checkinSubmissionVersion: { findUnique: jest.fn().mockResolvedValue({ id: submissionId }) },
      submissionFile: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ file: { ...file, ...overrides, wechatReview: review } }),
      },
      groupManagementLog: { create: jest.fn() },
    };
    const storage = {
      head: jest.fn().mockResolvedValue({ sizeBytes: 100, mimeType: 'audio/mp4', etag: 'etag-1' }),
      accessUrl: jest
        .fn()
        .mockReturnValue({ url: 'https://example.test/audio', expiresAt: new Date() }),
    };
    const service = new GroupMemberAudioAccessService(
      {
        $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService,
      storage as unknown as StorageGateway,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    return { service, storage };
  }

  it('refuses a legacy manually passed recording', async () => {
    const { service, storage } = setup(null);
    await expect(
      service.grant(actorId, groupId, submissionId, fileId, 'request'),
    ).rejects.toMatchObject({ status: 409 });
    expect(storage.head).not.toHaveBeenCalled();
  });

  it('grants access after a matching WeChat pass', async () => {
    const { service, storage } = setup({ state: 'PASSED', objectKey, etag: file.etag });
    await expect(
      service.grant(actorId, groupId, submissionId, fileId, 'request'),
    ).resolves.toMatchObject({ fileId });
    expect(storage.accessUrl).toHaveBeenCalledTimes(1);
  });

  it('does not issue a link after an approved recording enters deletion', async () => {
    const { service, storage } = setup(
      { state: 'PASSED', objectKey, etag: file.etag },
      { deletedAt: new Date() },
    );
    await expect(
      service.grant(actorId, groupId, submissionId, fileId, 'request'),
    ).rejects.toMatchObject({ status: 409 });
    expect(storage.head).not.toHaveBeenCalled();
    expect(storage.accessUrl).not.toHaveBeenCalled();
  });
});
