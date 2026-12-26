import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';

describe('historical unmounted compatibility: makeup visible text safety', () => {
  const activityId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';

  function setup() {
    const transaction = jest.fn();
    const findRequest = jest.fn().mockResolvedValue(null);
    const db = {
      makeupRequest: { findUnique: findRequest, count: jest.fn().mockResolvedValue(0) },
      checkinSubmission: { count: jest.fn().mockResolvedValue(0) },
      activity: {
        findUnique: jest.fn().mockResolvedValue({
          type: 'CHECKIN',
          status: 'PUBLISHED',
          timezone: 'Asia/Shanghai',
          startAt: new Date(Date.now() - 5 * 86_400_000),
          endAt: null,
          rule: { frequencyType: 'DAILY', weekdays: [], customDates: [] },
          makeupRule: {
            enabled: true,
            requestWindowDays: 7,
            activityQuota: null,
            monthlyQuota: null,
          },
          groupId: null,
          ownerId: userId,
          members: [{ status: 'ACTIVE' }],
        }),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    const check = jest.fn().mockRejectedValue(new Error('content rejected'));
    const service = new MakeupService(
      db,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed: check } as unknown as ContentSafetyService,
    );
    return { service, check, transaction, findRequest };
  }

  it('rejects an unsafe request reason before a write transaction', async () => {
    const { service, check, transaction } = setup();
    await expect(
      service.request(
        activityId,
        userId,
        {
          targetDate: activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai'),
          reason: '违规理由',
        },
        'request-123',
        'req',
      ),
    ).rejects.toThrow('content rejected');
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '违规理由',
      expect.objectContaining({ kind: 'MAKEUP_ACTION' }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an unsafe review comment before a write transaction', async () => {
    const { service, check, transaction, findRequest } = setup();
    findRequest.mockResolvedValue({
      activityId,
      status: 'PENDING',
      reviewComment: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await expect(
      service.review(
        '33333333-3333-4333-8333-333333333333',
        userId,
        'REJECTED',
        { comment: '违规评语' },
        'req',
      ),
    ).rejects.toThrow('content rejected');
    expect(check).toHaveBeenCalledWith(
      userId,
      3,
      '违规评语',
      expect.objectContaining({
        kind: 'MAKEUP_ACTION',
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });
});
