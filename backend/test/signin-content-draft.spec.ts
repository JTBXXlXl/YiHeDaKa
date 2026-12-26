import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { SigninSessionController } from '../src/modules/checkin/signin.controller';
import { SigninService } from '../src/modules/checkin/signin.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('historical unmounted compatibility: M8 signin session failure recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const activityId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'request-1' } as RequestWithId;
  const body = {
    title: '晨间签到',
    // 相对「当前时刻」必须仍未结束，否则会在鉴权/送审前被时间校验拦下。
    startsAt: '2030-01-02T01:00:00.000Z',
    endsAt: '2030-01-02T02:00:00.000Z',
  };

  it('does not send an unauthorized session title to text review', async () => {
    const safety = { assertTextAllowed: jest.fn() };
    const db = {
      checkinSession: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (action: (tx: object) => Promise<unknown>) =>
        action({
          $queryRaw: jest.fn(),
          activity: { findUnique: jest.fn().mockResolvedValue(null) },
        }),
      ),
    } as unknown as PrismaService;
    const service = new SigninService(
      db,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
    );
    await expect(
      service.createSession(activityId, userId, body, 'request_key_123', 'request-1'),
    ).rejects.toMatchObject({ status: 404 });
    expect(safety.assertTextAllowed).not.toHaveBeenCalled();
  });

  it('preserves the complete create request in a private draft context', async () => {
    const safety = {
      assertTextAllowed: jest
        .fn()
        .mockRejectedValue(new AppException(ErrorCode.CONTENT_REJECTED, '未通过', 409)),
    };
    const db = {
      checkinSession: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (action: (tx: object) => Promise<unknown>) =>
        action({
          $queryRaw: jest.fn(),
          activity: {
            findUnique: jest.fn().mockResolvedValue({
              ownerId: userId,
              type: 'SIGNIN',
              status: 'PUBLISHED',
              group: null,
              members: [{ status: 'ACTIVE' }],
              startAt: new Date('2026-11-30T00:00:00Z'),
              endAt: null,
            }),
          },
        }),
      ),
    } as unknown as PrismaService;
    const service = new SigninService(
      db,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
    );
    await expect(
      service.createSession(activityId, userId, body, 'request_key_123', 'request-1'),
    ).rejects.toMatchObject({ code: ErrorCode.CONTENT_REJECTED });
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(userId, 3, body.title, {
      kind: 'SIGNIN_EDIT',
      targetId: activityId,
      requestKey: 'request_key_123',
      snapshot: body,
    });
  });

  it('retries with the original key and draft version', async () => {
    const updatedAt = new Date('2026-11-26T00:00:00Z');
    const expiresAt = new Date('2026-11-27T00:00:00Z');
    const createSession = jest.fn().mockResolvedValue({ id: 'session' });
    const controller = new SigninSessionController(
      { createSession } as unknown as SigninService,
      {
        detail: jest.fn().mockResolvedValue({
          id: draftId,
          kind: 'SIGNIN_EDIT',
          targetId: activityId,
          requestKey: 'request_key_123',
          snapshot: body,
          updatedAt,
          expiresAt,
        }),
      } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDraft({ id: activityId, draftId }, request);
    expect(createSession).toHaveBeenCalledWith(
      activityId,
      userId,
      body,
      'request_key_123',
      'request-1',
      { id: draftId, updatedAt, expiresAt },
    );
  });
});
