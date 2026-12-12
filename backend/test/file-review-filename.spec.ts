import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileReviewService } from '../src/modules/file/file-review.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

describe('staff file list filename display', () => {
  it('does not expose a historical filename to a reviewer in live mode', async () => {
    const db = {
      file: { count: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn().mockResolvedValue([
        1,
        [
          {
            id: 'file',
            ownerId: 'owner',
            category: 'IMAGE',
            originalName: '旧原名.png',
            filenameWechatPassedAt: null,
            mimeType: 'image/png',
            sizeBytes: 100n,
            uploadedAt: new Date(),
          },
        ],
      ]),
    } as unknown as PrismaService;
    const service = new FileReviewService(
      db,
      { requireAny: jest.fn() } as unknown as PlatformRoleService,
      {} as StorageGateway,
      {} as AuditService,
      {} as OutboxService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    const result = await service.pending('reviewer', 1, 20);
    expect(result.items[0]).toMatchObject({ originalName: '图片附件', sizeBytes: 100 });
    expect(result.items[0]).not.toHaveProperty('filenameWechatPassedAt');
  });
});
