import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { FileService } from '../src/modules/file/file.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('comment attachments in live safety mode', () => {
  const itemId = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const viewerId = '33333333-3333-4333-8333-333333333333';
  const row = {
    itemId,
    id: '44444444-4444-4444-8444-444444444444',
    ownerId,
    auditStatus: 'PASSED',
    wechatPassed: false,
    status: 'BOUND',
    deletedAt: null as Date | null,
    originalName: '旧附件.png',
    filenameWechatPassedAt: null as Date | null,
    mimeType: 'image/png',
    sizeBytes: 100,
    category: 'IMAGE',
    videoDurationMs: null,
    audioDurationMs: null,
    coverStatus: null,
  };

  function setup(file: typeof row) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([file]),
    } as unknown as Prisma.TransactionClient;
    const service = new CheckinInteractionService(
      {} as PrismaService,
      {} as AuditService,
      {} as InboxService,
      {} as FileService,
      {} as ContentSafetyService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    ) as unknown as {
      loadFiles: (
        tx: Prisma.TransactionClient,
        kind: 'comment' | 'review',
        ids: string[],
        viewer: string,
      ) => Promise<Map<string, Array<{ id: string }>>>;
    };
    return { service, tx };
  }

  it('hides a legacy passed attachment from another user', async () => {
    const { service, tx } = setup(row);
    const files = await service.loadFiles(tx, 'comment', [itemId], viewerId);
    expect(files.get(itemId)).toBeUndefined();
  });

  it('keeps the attachment visible to its owner', async () => {
    const { service, tx } = setup(row);
    const files = await service.loadFiles(tx, 'comment', [itemId], ownerId);
    expect(files.get(itemId)).toEqual([expect.objectContaining({ id: row.id })]);
  });

  it('shows a reviewed attachment to another user', async () => {
    const { service, tx } = setup({ ...row, wechatPassed: true });
    const files = await service.loadFiles(tx, 'review', [itemId], viewerId);
    expect(files.get(itemId)).toEqual([expect.objectContaining({ id: row.id, originalName: '图片附件' })]);
  });

  it('hides a deleted attachment from its owner', async () => {
    const { service, tx } = setup({ ...row, deletedAt: new Date(), status: 'DELETING' });
    const files = await service.loadFiles(tx, 'comment', [itemId], ownerId);
    expect(files.get(itemId)).toBeUndefined();
  });
});
