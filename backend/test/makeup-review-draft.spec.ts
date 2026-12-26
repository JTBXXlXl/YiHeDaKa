import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { MakeupRequestController } from '../src/modules/makeup/makeup.controller';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('historical unmounted compatibility: M8 makeup review draft routes', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const requestId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'http-request' } as RequestWithId;
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');
  const draft = (snapshot: unknown, targetId = requestId) => ({
    id: draftId,
    kind: 'MAKEUP_ACTION',
    targetId,
    snapshot,
    updatedAt,
    expiresAt,
  });

  it('edits only the comment while preserving the original decision', async () => {
    const replaceMakeupReview = jest.fn().mockResolvedValue(undefined);
    const detail = jest.fn().mockResolvedValue(draft({ action: 'REJECTED', comment: '旧评语' }));
    const controller = new MakeupRequestController(
      { assertReviewAccess: jest.fn().mockResolvedValue(undefined) } as unknown as MakeupService,
      {} as CheckinService,
      { detail, replaceMakeupReview } as unknown as ContentSafetyDraftService,
    );
    await controller.updateDraft({ id: requestId, draftId }, { comment: '新评语' }, request);
    expect(replaceMakeupReview).toHaveBeenCalledWith(userId, draftId, requestId, {
      action: 'REJECTED',
      comment: '新评语',
    });
  });

  it('retries with the draft version and original decision', async () => {
    const review = jest.fn().mockResolvedValue({ status: 'REJECTED' });
    const controller = new MakeupRequestController(
      { review } as unknown as MakeupService,
      {} as CheckinService,
      {
        detail: jest.fn().mockResolvedValue(draft({ action: 'REJECTED', comment: '新评语' })),
      } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDraft({ id: requestId, draftId }, request);
    expect(review).toHaveBeenCalledWith(
      requestId,
      userId,
      'REJECTED',
      { comment: '新评语' },
      'http-request',
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([
    draft({ action: 'REJECTED', comment: '评语' }, '44444444-4444-4444-8444-444444444444'),
    draft({ action: 'REJECTED', comment: '' }),
    draft({ action: 'OTHER', comment: '评语' }),
    draft({ action: 'APPROVED', comment: 42 }),
  ])('rejects mismatched or malformed drafts before applying a decision', async (value) => {
    const review = jest.fn();
    const controller = new MakeupRequestController(
      { review } as unknown as MakeupService,
      {} as CheckinService,
      { detail: jest.fn().mockResolvedValue(value) } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id: requestId, draftId }, request)).rejects.toHaveProperty(
      'status',
    );
    expect(review).not.toHaveBeenCalled();
  });

  it('rejects an empty replacement for a rejection reason', async () => {
    const replaceMakeupReview = jest.fn();
    const controller = new MakeupRequestController(
      { assertReviewAccess: jest.fn().mockResolvedValue(undefined) } as unknown as MakeupService,
      {} as CheckinService,
      {
        detail: jest.fn().mockResolvedValue(draft({ action: 'REJECTED', comment: '旧评语' })),
        replaceMakeupReview,
      } as unknown as ContentSafetyDraftService,
    );
    await expect(
      controller.updateDraft({ id: requestId, draftId }, { comment: '' }, request),
    ).rejects.toHaveProperty('status', 400);
    expect(replaceMakeupReview).not.toHaveBeenCalled();
  });

  it('rejects a stale draft version before updating the approval status', async () => {
    const row = {
      activityId: requestId,
      status: 'PENDING',
      reviewComment: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    const update = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      makeupRequest: { findUniqueOrThrow: jest.fn().mockResolvedValue(row), update },
    };
    const db = {
      makeupRequest: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new MakeupService(
      db,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    Object.assign(service, { activity: jest.fn().mockResolvedValue({}) });
    await expect(
      service.review(requestId, userId, 'REJECTED', { comment: '修正评语' }, 'http-request', {
        id: draftId,
        updatedAt,
        expiresAt,
      }),
    ).rejects.toHaveProperty('status', 409);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });
});
