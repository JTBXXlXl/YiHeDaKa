import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';

describe('group cover binding in live safety mode', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';

  it('rejects an oversized historical image before binding', async () => {
    const update = jest.fn();
    const tx = {
      file: {
        findUnique: jest.fn().mockResolvedValue({
          id,
          ownerId,
          activityId: null,
          category: 'IMAGE',
          status: 'UPLOADED',
          auditStatus: 'PASSED',
          sizeBytes: 10n * 1024n * 1024n + 1n,
          uploadSession: { status: 'UPLOADED' },
        }),
        update,
      },
    } as unknown as Prisma.TransactionClient;
    const service = new GroupService(
      {} as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      {} as ContentSafetyService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    ) as unknown as {
      bindCover: (tx: Prisma.TransactionClient, id: string, owner: string) => Promise<void>;
    };
    await expect(service.bindCover(tx, id, ownerId)).rejects.toMatchObject({ status: 404 });
    expect(update).not.toHaveBeenCalled();
  });
});
