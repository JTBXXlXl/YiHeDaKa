import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { ActivityController } from '../src/modules/activity/activity.controller';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { ActivityType } from '@prisma/client';

describe('M8 activity edit failed-content recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const body = { title: '待修改标题', description: '待修改说明' };

  function setup(ownerId = userId, status = 'PUBLISHED') {
    const transaction = jest.fn();
    const db = {
      activity: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            ownerId,
            groupId: null,
            planId: null,
            creationKey: 'normal.key',
          })
          .mockResolvedValueOnce({ status }),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    const reject = new Error('review rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const service = new ActivityService(
      db,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    return { service, transaction, assertTextAllowed, reject };
  }

  it('does not review or save a draft for a non-owner', async () => {
    const { service, transaction, assertTextAllowed } = setup('another-user');
    await expect(service.update(userId, id, body, 'req')).rejects.toMatchObject({ status: 404 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not review or save a draft for an ended activity', async () => {
    const { service, transaction, assertTextAllowed } = setup(userId, 'ENDED');
    await expect(service.update(userId, id, body, 'req')).rejects.toMatchObject({ status: 409 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('passes the complete private edit request and target before any shared write', async () => {
    const { service, transaction, assertTextAllowed, reject } = setup();
    await expect(service.update(userId, id, body, 'req')).rejects.toBe(reject);
    expect(assertTextAllowed).toHaveBeenCalledWith(userId, 3, body.title, {
      kind: 'ACTIVITY_EDIT',
      targetId: id,
      snapshot: body,
    });
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('M8 activity edit draft retry', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'req' } as RequestWithId;

  it('rejects a draft targeting another activity', async () => {
    const activities = { update: jest.fn() };
    const drafts = {
      detail: jest.fn().mockResolvedValue({
        kind: 'ACTIVITY_EDIT',
        targetId: 'other',
        snapshot: { title: '修改后标题' },
      }),
    };
    const controller = new ActivityController(
      activities as unknown as ActivityService,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id, draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(activities.update).not.toHaveBeenCalled();
  });

  it('validates the stored DTO before invoking the update path', async () => {
    const activities = { update: jest.fn() };
    const drafts = {
      detail: jest.fn().mockResolvedValue({
        kind: 'ACTIVITY_EDIT',
        targetId: id,
        snapshot: { title: '修改后标题', groupId: 'forged' },
      }),
    };
    const controller = new ActivityController(
      activities as unknown as ActivityService,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id, draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(activities.update).not.toHaveBeenCalled();
  });

  it('rejects a stale draft version before updating the activity', async () => {
    const row = {
      id,
      ownerId: userId,
      status: 'PUBLISHED',
      type: 'CHECKIN',
      groupId: null,
      planId: null,
      creationKey: 'normal.key',
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      activity: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn() },
      activityMember: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
    };
    const db = {
      activity: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new ActivityService(
      db,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    await expect(
      service.update(userId, id, { title: '修改后标题' }, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.activity.update).not.toHaveBeenCalled();
  });

  it('keeps the existing draft when the retry is rejected by text review', async () => {
    const row = {
      ownerId: userId,
      groupId: null,
      planId: null,
      creationKey: 'normal.key',
      status: 'PUBLISHED',
      type: 'CHECKIN',
    };
    const transaction = jest.fn();
    const db = {
      activity: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: transaction,
    } as unknown as PrismaService;
    const reject = new AppException(ErrorCode.CONTENT_REJECTED, '内容未通过安全审核', 400);
    const safety = { assertTextAllowed: jest.fn().mockRejectedValue(reject) };
    const service = new ActivityService(
      db,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
    );
    await expect(
      service.update(userId, id, { title: '待修改标题' }, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ response: { details: { draftId, draftSaved: true } } });
    expect(transaction).not.toHaveBeenCalled();
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(userId, 3, '待修改标题', undefined);
  });
});

describe('M8 activity creation draft recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const key = 'original.key';
  const body = { type: ActivityType.CHECKIN, title: '待修改活动标题', targetCheckinDays: 14 };
  const request = { authUser: { id: userId }, requestId: 'req' } as RequestWithId;

  it('rejects an invalid idempotency key before text review', async () => {
    const assertTextAllowed = jest.fn();
    const service = new ActivityService(
      {} as PrismaService,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    await expect(service.create(userId, body, 'req', 'bad')).rejects.toMatchObject({ status: 400 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
  });

  it('does not review or save a draft for a group member without create permission', async () => {
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: 'MEMBER' }),
      },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const groupAccess = { restoreExpired: jest.fn() };
    const assertTextAllowed = jest.fn();
    const service = new ActivityService(
      db,
      groupAccess as unknown as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    await expect(
      service.create(userId, { ...body, groupId: draftId, planId: draftId }, 'req', key),
    ).rejects.toMatchObject({ status: 403 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect((db as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
  });

  it('saves the complete private snapshot and original key before a shared write', async () => {
    const transaction = jest.fn();
    const reject = new Error('review rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const service = new ActivityService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    await expect(service.create(userId, body, 'req', key)).rejects.toBe(reject);
    expect(assertTextAllowed).toHaveBeenCalledWith(
      userId,
      3,
      body.title,
      expect.objectContaining({ kind: 'ACTIVITY_EDIT', snapshot: { ...body, creationKey: key } }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('retains the original key when editing and retrying a creation draft', async () => {
    const detail = jest.fn().mockResolvedValue({
      kind: 'ACTIVITY_EDIT',
      targetId: null,
      snapshot: { ...body, creationKey: key },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const drafts = { detail, replaceActivityCreate: jest.fn() };
    const activities = {
      assertCanCreate: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'created' }),
    };
    const controller = new ActivityController(
      activities as unknown as ActivityService,
      drafts as unknown as ContentSafetyDraftService,
    );
    await controller.editCreateDraft({ draftId }, body, request);
    expect(drafts.replaceActivityCreate).toHaveBeenCalledWith(userId, draftId, {
      ...body,
      creationKey: key,
    });
    await controller.retryCreateDraft({ draftId }, request);
    expect(activities.create).toHaveBeenCalledWith(
      userId,
      body,
      'req',
      key,
      expect.objectContaining({ id: draftId }),
    );
  });

  it('rejects a legacy creation draft without its original key', async () => {
    const activities = { create: jest.fn() };
    const drafts = {
      detail: jest
        .fn()
        .mockResolvedValue({ kind: 'ACTIVITY_EDIT', targetId: null, snapshot: body }),
    };
    const controller = new ActivityController(
      activities as unknown as ActivityService,
      drafts as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(activities.create).not.toHaveBeenCalled();
  });

  it('rejects a stale draft version before creating an activity', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), activity: { create: jest.fn() } };
    const db = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new ActivityService(
      db,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    await expect(
      service.create(userId, body, 'req', key, {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.activity.create).not.toHaveBeenCalled();
  });

  it('consumes the current draft version in the same creation transaction', async () => {
    const createdId = '44444444-4444-4444-8444-444444444444';
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const db = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new ActivityService(
      db,
      {} as GroupActivityAccessService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    const createInTransaction = jest
      .spyOn(service, 'createInTransaction')
      .mockResolvedValue({ id: createdId, created: true });
    jest.spyOn(service, 'get').mockResolvedValue({ id: createdId } as never);
    const retryDraft = {
      id: draftId,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    await expect(service.create(userId, body, 'req', key, retryDraft)).resolves.toMatchObject({
      id: createdId,
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(createInTransaction).toHaveBeenCalledWith(tx, userId, body, 'req', key);
  });
});
