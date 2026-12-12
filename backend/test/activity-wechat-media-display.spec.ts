import { allowContentSafety } from './content-safety.stub';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';

describe('activity media display in live safety mode', () => {
  const coverId = 'cover';
  const mediaId = 'media';
  const row = {
    id: 'activity',
    ownerId: 'owner',
    groupId: null,
    members: [{ status: 'ACTIVE' }],
    group: null,
    rule: null,
    type: 'CHECKIN',
    title: 'activity',
    coverFileId: coverId,
    overviewMediaFileIds: [mediaId],
    openToMembers: false,
    interactionEnabled: true,
    planId: null,
    requiredInPlan: null,
    targetCheckinDays: null,
    status: 'PUBLISHED',
    startAt: new Date(0),
    endAt: null,
  };

  function setup(reviewState: string | null, ownerId = 'owner', staleReview = false) {
    const file = (id: string) => ({
      id,
      ownerId,
      auditStatus: 'PASSED',
      objectKey: `${id}-key`,
      etag: `${id}-etag`,
      wechatReview: reviewState
        ? {
            state: reviewState,
            objectKey: staleReview ? 'old-key' : `${id}-key`,
            etag: `${id}-etag`,
          }
        : null,
    });
    const db = {
      activity: { count: jest.fn(), findMany: jest.fn() },
      file: { findMany: jest.fn().mockResolvedValue([file(coverId), file(mediaId)]) },
      $transaction: jest.fn().mockResolvedValue([1, [row]]),
    } as unknown as PrismaService;
    const groupAccess = {
      restoreExpiredForUser: jest.fn(),
    } as unknown as GroupActivityAccessService;
    const service = new ActivityService(
      db,
      groupAccess,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      allowContentSafety,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    jest
      .spyOn(service as never, 'checkinUserCounts' as never)
      .mockResolvedValue(new Map() as never);
    return { service, db };
  }

  const page = { page: 1, pageSize: 20 };

  it('hides pending media IDs from another member in the list', async () => {
    const { service } = setup(null);
    const result = await service.list('reader', page);
    expect(result.items[0]).toMatchObject({ coverFileId: null, overviewMediaFileIds: [] });
  });

  it('shows approved media IDs to another member', async () => {
    const { service } = setup('PASSED');
    const result = await service.list('reader', page);
    expect(result.items[0]).toMatchObject({
      coverFileId: coverId,
      overviewMediaFileIds: [mediaId],
    });
  });

  it('hides IDs when the passed review belongs to an older object', async () => {
    const { service } = setup('PASSED', 'owner', true);
    const result = await service.list('reader', page);
    expect(result.items[0]).toMatchObject({ coverFileId: null, overviewMediaFileIds: [] });
  });

  it('keeps pending media IDs visible to the file owner', async () => {
    const { service } = setup(null);
    const result = await service.list('owner', page);
    expect(result.items[0]).toMatchObject({
      coverFileId: coverId,
      overviewMediaFileIds: [mediaId],
    });
  });
});
