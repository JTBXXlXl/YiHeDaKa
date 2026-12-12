import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { SigninService } from '../src/modules/checkin/signin.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { HelpService } from '../src/modules/help/help.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';
import { ContentReportService } from '../src/modules/checkin/content-report.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import {
  ReportAction,
  ReportDecision,
  ReportReason,
  ReportTarget,
} from '../src/modules/checkin/content-report.dto';

describe('M8 visible text entry checks', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const rejected = new Error('content rejected');

  it('blocks an unsafe signin session title before its write transaction', async () => {
    const transaction = jest.fn();
    const check = jest.fn().mockRejectedValue(rejected);
    const service = new SigninService(
      {
        checkinSession: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: transaction,
      } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    await expect(
      service.createSession(
        userId,
        userId,
        {
          title: '危险场次',
          startsAt: new Date(Date.now() + 60_000).toISOString(),
          endsAt: new Date(Date.now() + 120_000).toISOString(),
        },
        'session-123',
        'req',
      ),
    ).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '危险场次',
      expect.objectContaining({ kind: 'SIGNIN_EDIT' }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('lets platform-authorized help edits reach the write transaction without WeChat review', async () => {
    const transaction = jest.fn().mockRejectedValue(rejected);
    const service = new HelpService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      { requireAny: jest.fn().mockResolvedValue(undefined) } as unknown as PlatformRoleService,
      {} as ContentSafetyDraftService,
    );
    await expect(
      service.createArticle(
        userId,
        {
          code: 'FAQ_1',
          categoryId: userId,
          title: '开发者标题',
          content: '开发者正文',
          status: 'PUBLISHED',
        },
        'req',
      ),
    ).rejects.toBe(rejected);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('blocks unsafe report text before the report transaction', async () => {
    const transaction = jest.fn();
    const check = jest.fn().mockRejectedValue(rejected);
    const service = new ContentReportService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    await expect(
      service.create(
        userId,
        {
          targetType: ReportTarget.CHECKIN_COMMENT,
          targetId: userId,
          reason: ReportReason.OTHER,
          description: '危险说明',
        },
        'req',
      ),
    ).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '危险说明',
      expect.objectContaining({ kind: 'REPORT_ACTION' }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('blocks unsafe moderation resolution before changing report state', async () => {
    const transaction = jest.fn();
    const check = jest.fn().mockRejectedValue(rejected);
    const service = new ContentReportService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as CheckinInteractionService,
      {} as InboxService,
      {} as CheckinLifecycleService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    await expect(
      service.review(
        userId,
        userId,
        {
          status: ReportDecision.RESOLVED,
          action: ReportAction.DELETE_SOFT,
          resolution: '危险处理说明',
        },
        'req',
      ),
    ).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '危险处理说明',
      expect.objectContaining({ kind: 'REPORT_ACTION' }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
