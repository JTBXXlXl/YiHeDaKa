import { createHash } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { FileService } from '../src/modules/file/file.service';
import { DailyFactService } from '../src/modules/statistics/daily-fact.service';

describe('M8 failed check-in submission draft', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const activityId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const updatedAt = new Date('2026-11-26T01:00:00Z');
  const expiresAt = new Date('2026-11-27T01:00:00Z');
  const snapshot = {
    activityId,
    title: '旧标题',
    text: '旧正文',
    creationKey: 'stablekey',
    makeupRequestId: null,
  };

  function setup(value: unknown = snapshot, targetId = activityId) {
    const detail = jest.fn().mockResolvedValue({
      id: draftId,
      kind: 'CHECKIN_SUBMISSION',
      targetId,
      snapshot: value,
      updatedAt,
      expiresAt,
    });
    const replaceCheckinSubmission = jest.fn();
    const drafts = { detail, replaceCheckinSubmission } as unknown as ContentSafetyDraftService;
    const service = new CheckinService(
      {} as PrismaService,
      {} as FileService,
      {} as AuditService,
      {} as OutboxService,
      {} as ContentSafetyService,
      {} as DailyFactService,
      drafts,
    );
    Object.assign(service, { assertCanSubmitBeforeReview: jest.fn() });
    return { service, detail, replaceCheckinSubmission };
  }

  it('preserves original request key and activity when editing', async () => {
    const { service, replaceCheckinSubmission } = setup();
    const body = { activityId, title: '新标题', text: '新正文' };
    await service.updateSubmissionDraft(userId, activityId, draftId, body);
    expect(replaceCheckinSubmission).toHaveBeenCalledWith(userId, draftId, activityId, updatedAt, {
      ...body,
      creationKey: 'stablekey',
      makeupRequestId: null,
    });
  });

  it('retries with the original key and draft version', async () => {
    const { service } = setup();
    const create = jest.fn();
    Object.assign(service, { create });
    await service.retrySubmissionDraft(userId, activityId, draftId, 'request');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ activityId, title: '旧标题' }),
      userId,
      'stablekey',
      'request',
      undefined,
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([1, 0])(
    'consumes an already-created matching draft only at its saved version (%i)',
    async (changed) => {
      const body = { activityId, title: '旧标题', text: '旧正文' };
      const requestHash = createHash('sha256')
        .update(
          JSON.stringify({
            activityId,
            bookId: null,
            makeupRequestId: null,
            text: body.text,
            title: body.title,
            fileIds: [],
            batchId: null,
            location: null,
          }),
        )
        .digest('hex');
      const executeRaw = jest.fn().mockResolvedValue(changed);
      const db = {
        checkinSubmission: {
          findUnique: jest.fn().mockResolvedValue({ id: draftId, requestHash }),
        },
        $executeRaw: executeRaw,
      } as unknown as PrismaService;
      const service = new CheckinService(
        db,
        {} as FileService,
        {} as AuditService,
        {} as OutboxService,
        {} as ContentSafetyService,
      );
      const result = jest.fn().mockResolvedValue({ id: draftId });
      Object.assign(service, { result });
      const call = service.create(body, userId, 'stablekey', 'request', undefined, {
        id: draftId,
        updatedAt,
        expiresAt,
      });
      if (changed === 1) await expect(call).resolves.toEqual({ id: draftId });
      else await expect(call).rejects.toHaveProperty('status', 409);
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(result).toHaveBeenCalledTimes(changed);
    },
  );

  it('keeps the draft when the original key belongs to different content', async () => {
    const executeRaw = jest.fn();
    const db = {
      checkinSubmission: {
        findUnique: jest.fn().mockResolvedValue({ id: draftId, requestHash: 'different' }),
      },
      $executeRaw: executeRaw,
    } as unknown as PrismaService;
    const service = new CheckinService(
      db,
      {} as FileService,
      {} as AuditService,
      {} as OutboxService,
      {} as ContentSafetyService,
    );
    await expect(
      service.create(
        { activityId, title: '旧标题', text: '旧正文' },
        userId,
        'stablekey',
        'request',
        undefined,
        { id: draftId, updatedAt, expiresAt },
      ),
    ).rejects.toHaveProperty('status', 409);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    [snapshot, '44444444-4444-4444-8444-444444444444'],
    [{ ...snapshot, activityId: '44444444-4444-4444-8444-444444444444' }, activityId],
    [{ ...snapshot, creationKey: '' }, activityId],
  ])('rejects a mismatched or malformed draft', async (value, targetId) => {
    const { service } = setup(value, targetId);
    await expect(
      service.retrySubmissionDraft(userId, activityId, draftId, 'request'),
    ).rejects.toHaveProperty('status');
  });
});
