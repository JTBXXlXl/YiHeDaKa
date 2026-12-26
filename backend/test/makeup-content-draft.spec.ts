import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { MakeupActivityController } from '../src/modules/makeup/makeup.controller';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('historical unmounted compatibility: M8 makeup request failure draft', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const activityId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'retry-request' } as RequestWithId;
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');
  const draft = (snapshot: unknown, targetId = activityId) => ({
    id: draftId,
    kind: 'MAKEUP_ACTION',
    targetId,
    snapshot,
    updatedAt,
    expiresAt,
  });

  it('edits the complete application while keeping its original request key', async () => {
    const replaceMakeupRequest = jest.fn().mockResolvedValue(undefined);
    const detail = jest.fn().mockResolvedValue(
      draft({
        targetDate: '2026-11-24',
        reason: '旧理由',
        creationKey: 'makeup_key_123',
      }),
    );
    const controller = new MakeupActivityController(
      { getRule: jest.fn().mockResolvedValue({}) } as unknown as MakeupService,
      { detail, replaceMakeupRequest } as unknown as ContentSafetyDraftService,
    );
    await controller.updateDraft(
      { id: activityId, draftId },
      {
        targetDate: '2026-11-25',
        reason: '新理由',
      },
      request,
    );
    expect(replaceMakeupRequest).toHaveBeenCalledWith(userId, draftId, activityId, {
      targetDate: '2026-11-25',
      reason: '新理由',
      creationKey: 'makeup_key_123',
    });
  });

  it('retries with the original request key and draft version', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'created-request' });
    const controller = new MakeupActivityController(
      { request: create } as unknown as MakeupService,
      {
        detail: jest.fn().mockResolvedValue(
          draft({
            targetDate: '2026-11-25',
            reason: '新理由',
            creationKey: 'makeup_key_123',
          }),
        ),
      } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDraft({ id: activityId, draftId }, request);
    expect(create).toHaveBeenCalledWith(
      activityId,
      userId,
      { targetDate: '2026-11-25', reason: '新理由' },
      'makeup_key_123',
      'retry-request',
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([
    draft(
      { targetDate: '2026-11-25', reason: '理由', creationKey: 'makeup_key_123' },
      '44444444-4444-4444-8444-444444444444',
    ),
    draft({ targetDate: '2026-11-25', reason: '理由', creationKey: 'bad' }),
    draft({ targetDate: 'invalid', reason: '理由', creationKey: 'makeup_key_123' }),
  ])(
    'rejects wrong targets and invalid snapshots before creating an application',
    async (value) => {
      const create = jest.fn();
      const controller = new MakeupActivityController(
        { request: create } as unknown as MakeupService,
        { detail: jest.fn().mockResolvedValue(value) } as unknown as ContentSafetyDraftService,
      );
      await expect(
        controller.retryDraft({ id: activityId, draftId }, request),
      ).rejects.toHaveProperty('status');
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('checks membership and rule before sending application text for review', async () => {
    const safety = { assertTextAllowed: jest.fn() };
    const db = {
      makeupRequest: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const service = new MakeupService(
      db,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
    );
    Object.assign(service, { activity: jest.fn().mockRejectedValue(new Error('no access')) });
    await expect(
      service.request(
        activityId,
        userId,
        {
          targetDate: '2026-11-25',
          reason: '理由',
        },
        'makeup_key_123',
        'req',
      ),
    ).rejects.toThrow('no access');
    expect(safety.assertTextAllowed).not.toHaveBeenCalled();
  });
});
