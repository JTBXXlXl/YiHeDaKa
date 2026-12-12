import { FileAccessMode } from '../src/modules/file/file.dto';
import { FileService } from '../src/modules/file/file.service';
import { PrismaService } from '../src/database/prisma.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { AuditService } from '../src/infrastructure/audit/audit.service';

describe('M9-BE-02 audio access audit', () => {
  const file = {
    id: 'file-id',
    activityId: 'activity-id',
    ownerId: 'user-id',
    originalName: 'voice.m4a',
    mimeType: 'audio/mp4',
    sizeBytes: 16n,
    category: 'AUDIO',
    status: 'BOUND',
    auditStatus: 'PENDING',
    uploadedAt: new Date(),
    objectKey: 'uploads/key.m4a',
    etag: 'etag',
    videoDurationMs: null,
    audioDurationMs: 1000,
    coverStatus: null,
  };
  const db = { $queryRaw: jest.fn() };
  const storage = { head: jest.fn(), accessUrl: jest.fn() };
  const audit = { write: jest.fn() };
  const service = new FileService(
    db as unknown as PrismaService,
    storage as unknown as StorageGateway,
    {} as UploadPolicy,
    audit as unknown as AuditService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    db.$queryRaw.mockResolvedValue([file]);
    storage.head.mockResolvedValue({ sizeBytes: 16, mimeType: 'audio/mp4', etag: 'etag' });
    storage.accessUrl.mockReturnValue({
      url: 'https://example.invalid/signed',
      expiresAt: new Date(),
    });
    audit.write.mockResolvedValue(undefined);
  });

  it('does not record a grant when signing fails', async () => {
    storage.accessUrl.mockImplementation(() => {
      throw new Error('signing unavailable');
    });
    await expect(
      service.access('file-id', 'user-id', FileAccessMode.PREVIEW, 'request-id'),
    ).rejects.toThrow('signing unavailable');
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('records a grant after signing succeeds without logging the URL', async () => {
    const result = await service.access('file-id', 'user-id', FileAccessMode.PREVIEW, 'request-id');
    expect(result.url).toBe('https://example.invalid/signed');
    expect(audit.write).toHaveBeenCalledWith({
      actorId: 'user-id',
      action: 'AUDIO_ACCESS_GRANTED',
      targetType: 'File',
      targetId: 'file-id',
      requestId: 'request-id',
    });
    expect(JSON.stringify(audit.write.mock.calls)).not.toContain('signed');
  });
});
