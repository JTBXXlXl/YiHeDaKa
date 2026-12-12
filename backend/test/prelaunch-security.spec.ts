import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { PrismaService } from '../src/database/prisma.service';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { rm, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { UploadService } from '../src/modules/file/upload.service';
import { acceptMediaReview } from './content-safety.stub';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileReviewService } from '../src/modules/file/file-review.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

describe('prelaunch security regressions', () => {
  it('does not accept a fabricated WebM filename duration', async () => {
    const bytes = Buffer.from('1a45dfa3000000', 'hex');
    const storage = { range: jest.fn().mockResolvedValue(bytes) } as unknown as StorageGateway;
    const probe = new AudioMetadataProbe(storage, {} as VideoMetadataProbe);
    await expect(
      probe.probe('x.webm', bytes.length, 'durationTime=600000.webm'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('never signs rejected or pending avatars for public presentation', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const accessUrl = jest.fn();
    const presenter = new AvatarUrlPresenter(
      { file: { findMany } } as unknown as PrismaService,
      { accessUrl } as unknown as StorageGateway,
    );
    const id = '11111111-1111-4111-8111-111111111111';
    expect(await presenter.present(id)).toBeNull();
    const query = findMany.mock.calls[0] as unknown as [{ where: { auditStatus: string } }];
    expect(query[0].where.auditStatus).toBe('PASSED');
    expect(accessUrl).not.toHaveBeenCalled();
  });

  it('seals uploads before use, so an outstanding source writer cannot change the final bytes', async () => {
    const root = `storage/test-prelaunch-${randomUUID()}`;
    const config = {
      get: (key: string) => ({ COS_MODE: 'local', LOCAL_STORAGE_ROOT: root })[key],
    } as unknown as ConfigService<EnvironmentVariables, true>;
    const gateway = new StorageGateway(config);
    const key = `uploads/${randomUUID()}/${randomUUID()}/${randomUUID()}.png`;
    try {
      await gateway.putLocal(key, {
        bytes: Buffer.from('first'),
        sizeBytes: 5,
        mimeType: 'image/png',
      });
      const initial = await gateway.head(key);
      const sealed = await gateway.seal(key, initial!);
      await gateway.putLocal(key, {
        bytes: Buffer.from('other'),
        sizeBytes: 5,
        mimeType: 'image/png',
      });
      expect(await gateway.readObject(sealed.objectKey)).toEqual(Buffer.from('first'));
      await expect(
        gateway.issue(sealed.objectKey, randomUUID(), new Date(Date.now() + 60000)),
      ).rejects.toMatchObject({ status: 503 });
    } finally {
      await rm(resolve(root), { recursive: true, force: true });
    }
  });

  it('rejects an oversized stream and removes its temporary file', async () => {
    const root = `storage/test-prelaunch-${randomUUID()}`;
    const gateway = new StorageGateway({
      get: (key: string) => ({ COS_MODE: 'local', LOCAL_STORAGE_ROOT: root })[key],
    } as unknown as ConfigService<EnvironmentVariables, true>);
    const user = randomUUID(),
      activity = randomUUID();
    const key = `uploads/${user}/${activity}/${randomUUID()}.png`;
    try {
      await expect(
        gateway.putLocalStream(key, Readable.from([Buffer.from('too large')]), 2, 'image/png'),
      ).rejects.toMatchObject({ status: 413 });
      expect(await readdir(resolve(root, 'uploads', user, activity))).toEqual([]);
      expect(await gateway.head(key)).toBeNull();
    } finally {
      await rm(resolve(root), { recursive: true, force: true });
    }
  });

  it('checks session ownership before consuming any body bytes', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ ok: true }]),
      uploadStreamLease: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      uploadSession: { findUnique: jest.fn().mockResolvedValue({ ownerId: 'someone-else' }) },
    };
    const db = { $transaction: (fn: (value: unknown) => unknown) => fn(tx) };
    const putLocalStream = jest.fn();
    const uploads = new UploadService(
      db as unknown as PrismaService,
      {} as UploadPolicy,
      { putLocalStream } as unknown as StorageGateway,
      {} as VideoMetadataProbe,
      {} as AudioMetadataProbe,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed: jest.fn() } as unknown as ContentSafetyService,
      acceptMediaReview,
    );
    const source = Readable.from([Buffer.from('secret')]);
    await expect(
      uploads.receiveLocal('file', 'attacker', 'image/png', source),
    ).rejects.toMatchObject({ status: 404 });
    expect(source.readableFlowing).toBeNull();
    expect(putLocalStream).not.toHaveBeenCalled();
    source.destroy();
  });

  it('rejects unauthorized moderation before reading a file or creating a grant', async () => {
    const roles = { requireAny: jest.fn().mockRejectedValue(new Error('forbidden')) };
    const findUnique = jest.fn(),
      accessUrl = jest.fn();
    const reviews = new FileReviewService(
      { file: { findUnique } } as unknown as PrismaService,
      roles as unknown as PlatformRoleService,
      { accessUrl } as unknown as StorageGateway,
      {} as AuditService,
      {} as OutboxService,
    );
    await expect(reviews.access('ordinary-user', 'file', 'request')).rejects.toThrow('forbidden');
    expect(findUnique).not.toHaveBeenCalled();
    expect(accessUrl).not.toHaveBeenCalled();
  });
});
