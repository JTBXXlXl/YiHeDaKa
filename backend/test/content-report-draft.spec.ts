import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { ContentReportController } from '../src/modules/checkin/content-report.controller';
import { ContentReportService } from '../src/modules/checkin/content-report.service';
import {
  ReportDecision,
  ReportAction,
  ReportReason,
  ReportTarget,
} from '../src/modules/checkin/content-report.dto';

describe('M8 report description failure draft', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const targetId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'http-request' } as RequestWithId;
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');
  const snapshot = {
    targetType: ReportTarget.CHECKIN_COMMENT,
    targetId,
    reason: ReportReason.SPAM,
    description: '旧描述',
  };
  const draft = (value: unknown = snapshot, id = targetId) => ({
    id: draftId,
    kind: 'REPORT_ACTION',
    targetId: id,
    snapshot: value,
    updatedAt,
    expiresAt,
  });

  it('checks report visibility before sending description to WeChat', async () => {
    const check = jest.fn();
    const tx = { checkinComment: { findUnique: jest.fn().mockResolvedValue(null) } };
    const db = {
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new ContentReportService(
      db,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    await expect(service.create(userId, snapshot, 'http-request')).rejects.toHaveProperty(
      'status',
      404,
    );
    expect(check).not.toHaveBeenCalled();
  });

  it('passes the full private snapshot to safety and does not create a rejected report', async () => {
    const transaction = jest.fn();
    const check = jest.fn().mockRejectedValue(new Error('unsafe'));
    const service = new ContentReportService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    Object.assign(service, { assertCanReport: jest.fn().mockResolvedValue(undefined) });
    await expect(service.create(userId, snapshot, 'http-request')).rejects.toThrow('unsafe');
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '旧描述',
      expect.objectContaining({
        kind: 'REPORT_ACTION',
        targetId,
        snapshot,
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an unauthorized review before auditing its resolution text', async () => {
    const check = jest.fn();
    const tx = {
      contentReport: {
        findUnique: jest.fn().mockResolvedValue({ submissionId: targetId, status: 'OPEN' }),
      },
      platformUserRole: { findFirst: jest.fn().mockResolvedValue(null) },
      checkinSubmission: {
        findUnique: jest.fn().mockResolvedValue({ activity: { ownerId: targetId, group: null } }),
      },
    };
    const db = {
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new ContentReportService(
      db,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    await expect(
      service.review(
        draftId,
        userId,
        {
          status: ReportDecision.REJECTED,
          action: ReportAction.NO_ACTION,
          resolution: '处理说明',
        },
        'request',
      ),
    ).rejects.toHaveProperty('status', 404);
    expect(check).not.toHaveBeenCalled();
  });

  it('keeps the report target fixed when editing the reason and description', async () => {
    const replaceReportCreate = jest.fn().mockResolvedValue(undefined);
    const detail = jest.fn().mockResolvedValue(draft());
    const controller = new ContentReportController(
      {
        assertCanReport: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentReportService,
      { detail, replaceReportCreate } as unknown as ContentSafetyDraftService,
    );
    await controller.updateDraft(
      { id: targetId, draftId },
      { reason: ReportReason.ABUSE, description: '新描述' },
      request,
    );
    expect(replaceReportCreate).toHaveBeenCalledWith(userId, draftId, targetId, {
      targetType: ReportTarget.CHECKIN_COMMENT,
      targetId,
      reason: ReportReason.ABUSE,
      description: '新描述',
    });
  });

  it('retries with the stored target and draft version', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'report' });
    const controller = new ContentReportController(
      { create } as unknown as ContentReportService,
      { detail: jest.fn().mockResolvedValue(draft()) } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDraft({ id: targetId, draftId }, request);
    expect(create).toHaveBeenCalledWith(userId, snapshot, 'http-request', {
      id: draftId,
      updatedAt,
      expiresAt,
    });
  });

  it.each([
    draft(snapshot, '44444444-4444-4444-8444-444444444444'),
    draft({ ...snapshot, targetId: '44444444-4444-4444-8444-444444444444' }),
    draft({ ...snapshot, reason: ReportReason.OTHER, description: '' }),
    draft({ ...snapshot, reason: 'INVALID' }),
  ])('rejects mismatched or invalid drafts before creating a report', async (value) => {
    const create = jest.fn();
    const controller = new ContentReportController(
      { create } as unknown as ContentReportService,
      { detail: jest.fn().mockResolvedValue(value) } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id: targetId, draftId }, request)).rejects.toHaveProperty(
      'status',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects stale draft versions before creating a public report row', async () => {
    const create = jest.fn();
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), contentReport: { create } };
    const db = {
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new ContentReportService(
      db,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    Object.assign(service, {
      assertCanReport: jest.fn().mockResolvedValue(undefined),
      assertReportable: jest.fn().mockResolvedValue({ submissionId: targetId }),
    });
    await expect(
      service.create(userId, snapshot, 'http-request', { id: draftId, updatedAt, expiresAt }),
    ).rejects.toHaveProperty('status', 409);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('M8 report review failure draft', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const reportId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');
  const request = { authUser: { id: userId }, requestId: 'request' } as RequestWithId;
  const snapshot = {
    operation: 'REVIEW',
    status: ReportDecision.REJECTED,
    action: ReportAction.NO_ACTION,
    resolution: '旧说明',
  };
  const draft = (value: unknown = snapshot) => ({
    id: draftId,
    kind: 'REPORT_ACTION',
    targetId: reportId,
    updatedAt,
    expiresAt,
    snapshot: value,
  });

  it('edits only the resolution and preserves the review decision', async () => {
    const replaceReportReview = jest.fn();
    const controller = new ContentReportController(
      { assertCanReviewReport: jest.fn() } as unknown as ContentReportService,
      {
        detail: jest.fn().mockResolvedValue(draft()),
        replaceReportReview,
      } as unknown as ContentSafetyDraftService,
    );
    await controller.updateReviewDraft(
      { id: reportId, draftId },
      { resolution: '新说明' },
      request,
    );
    expect(replaceReportReview).toHaveBeenCalledWith(userId, draftId, reportId, updatedAt, {
      operation: 'REVIEW',
      status: ReportDecision.REJECTED,
      action: ReportAction.NO_ACTION,
      resolution: '新说明',
    });
  });

  it('retries with the saved report and version', async () => {
    const review = jest.fn();
    const controller = new ContentReportController(
      { review } as unknown as ContentReportService,
      { detail: jest.fn().mockResolvedValue(draft()) } as unknown as ContentSafetyDraftService,
    );
    await controller.retryReviewDraft({ id: reportId, draftId }, request);
    expect(review).toHaveBeenCalledWith(
      reportId,
      userId,
      expect.objectContaining({
        status: ReportDecision.REJECTED,
        action: ReportAction.NO_ACTION,
        resolution: '旧说明',
      }),
      'request',
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([
    { ...snapshot, operation: 'CREATE' },
    { ...snapshot, status: ReportDecision.IN_REVIEW, action: ReportAction.HIDE },
    { ...snapshot, status: ReportDecision.REJECTED, action: ReportAction.HIDE },
  ])('rejects an invalid review snapshot', async (value) => {
    const review = jest.fn();
    const controller = new ContentReportController(
      { review } as unknown as ContentReportService,
      { detail: jest.fn().mockResolvedValue(draft(value)) } as unknown as ContentSafetyDraftService,
    );
    await expect(
      controller.retryReviewDraft({ id: reportId, draftId }, request),
    ).rejects.toHaveProperty('status', 409);
    expect(review).not.toHaveBeenCalled();
  });

  it('rejects a stale draft before updating report state', async () => {
    const updateMany = jest.fn();
    const tx = {
      contentReport: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: reportId, submissionId: reportId, status: 'OPEN' }),
        updateMany,
      },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    const service = new ContentReportService(
      {
        $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) =>
          action(tx),
        ),
      } as unknown as PrismaService,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: jest.fn() } as unknown as ContentSafetyService,
    );
    Object.assign(service, {
      assertCanReviewReport: jest.fn(),
      canReview: jest.fn().mockResolvedValue(true),
    });
    await expect(
      service.review(
        reportId,
        userId,
        {
          status: ReportDecision.REJECTED,
          action: ReportAction.NO_ACTION,
          resolution: '说明',
        },
        'request',
        { id: draftId, updatedAt, expiresAt },
      ),
    ).rejects.toHaveProperty('status', 409);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
