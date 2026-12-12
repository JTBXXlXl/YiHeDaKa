import { ConfigService } from '@nestjs/config';
import { Prisma, UploadCategory } from '@prisma/client';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';

describe('activity media binding in live safety mode', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const activityId = '33333333-3333-4333-8333-333333333333';

  function setup(category: UploadCategory, sizeBytes = 1024n) {
    const file = {
      id,
      ownerId,
      activityId,
      category,
      sizeBytes,
      status: 'UPLOADED',
      deletedAt: null,
      auditStatus: 'PASSED',
      uploadSession: { status: 'UPLOADED' },
    };
    const updateMany = jest.fn();
    const update = jest.fn();
    const findMany = jest.fn().mockResolvedValue([file]);
    const findUnique = jest.fn().mockResolvedValue(file);
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id }]),
      file: {
        findMany,
        findUnique,
        updateMany,
        update,
      },
    } as unknown as Prisma.TransactionClient;
    const service = new ActivityService(
      {} as PrismaService,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {} as ContentSafetyService,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    ) as unknown as {
      bindOverviewMedia: (
        tx: Prisma.TransactionClient,
        ids: string[],
        owner: string,
        activity: string,
        existingIds?: string[],
      ) => Promise<void>;
      bindProfileFile: (
        tx: Prisma.TransactionClient,
        id: string,
        owner: string,
        activity: string,
        cover: boolean,
      ) => Promise<void>;
    };
    return { service, tx, updateMany, update, findMany, findUnique, file };
  }

  it('rejects a legacy video overview', async () => {
    const { service, tx, updateMany } = setup(UploadCategory.VIDEO);
    await expect(service.bindOverviewMedia(tx, [id], ownerId, activityId)).rejects.toMatchObject({
      status: 404,
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects an oversized legacy image cover', async () => {
    const { service, tx, update } = setup(UploadCategory.IMAGE, 10n * 1024n * 1024n + 1n);
    await expect(service.bindProfileFile(tx, id, ownerId, activityId, true)).rejects.toMatchObject({
      status: 404,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('allows a reviewable image overview', async () => {
    const { service, tx, updateMany } = setup(UploadCategory.IMAGE);
    await expect(service.bindOverviewMedia(tx, [id], ownerId, activityId)).resolves.toBeUndefined();
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('rejects a deleting image cover before binding', async () => {
    const { service, tx, update, findUnique, file } = setup(UploadCategory.IMAGE);
    findUnique.mockResolvedValueOnce({ ...file, deletedAt: new Date() });
    await expect(service.bindProfileFile(tx, id, ownerId, activityId, true)).rejects.toMatchObject({
      status: 404,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a deleting legacy overview reference', async () => {
    const { service, tx, updateMany, findMany, file } = setup(UploadCategory.IMAGE);
    findMany.mockResolvedValueOnce([{ ...file, status: 'BOUND', deletedAt: new Date() }]);
    await expect(
      service.bindOverviewMedia(tx, [id], ownerId, activityId, [id]),
    ).rejects.toMatchObject({ status: 404 });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
