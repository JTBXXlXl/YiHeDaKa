import { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { PlanController } from '../src/modules/plan/plan.controller';
import { PlanService } from '../src/modules/plan/plan.service';

describe('M8 plan edit draft retry', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const planId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'req_retry' } as RequestWithId;

  it('retries only an owned draft for the selected plan', async () => {
    const update = jest.fn().mockResolvedValue({ id: planId });
    const detail = jest.fn().mockResolvedValue({
      kind: 'PLAN_EDIT',
      targetId: planId,
      snapshot: { name: '新计划' },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const controller = new PlanController(
      { update } as unknown as PlanService,
      { detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id: planId, draftId }, request)).resolves.toEqual({
      id: planId,
    });
    expect(detail).toHaveBeenCalledWith(userId, draftId);
    expect(update).toHaveBeenCalledWith(
      userId,
      planId,
      { name: '新计划' },
      'req_retry',
      expect.objectContaining({ id: draftId }),
    );
  });

  it.each([
    { targetId: '44444444-4444-4444-8444-444444444444', snapshot: { name: '新计划' } },
    { targetId: planId, snapshot: { name: null } },
    { targetId: planId, snapshot: { name: '新计划', extra: 'unsafe' } },
  ])('hides mismatched or invalid snapshots', async ({ targetId, snapshot }) => {
    const update = jest.fn();
    const controller = new PlanController(
      { update } as unknown as PlanService,
      {
        detail: jest.fn().mockResolvedValue({ kind: 'PLAN_EDIT', targetId, snapshot }),
      } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft({ id: planId, draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([1, 0])('consumes an edit draft in the plan transaction (count %i)', async (count) => {
    const execute = jest.fn().mockResolvedValue(count);
    const tx = { $executeRaw: execute };
    const transaction = jest.fn(async (action: (client: typeof tx) => Promise<unknown>) =>
      action(tx),
    );
    const service = new PlanService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'assertCanEdit').mockResolvedValue();
    Object.assign(service, {
      lockPlanGroup: jest.fn(),
      planAccess: jest.fn().mockResolvedValue({
        plan: {
          id: planId,
          name: '新计划',
          goal: null,
          timezone: 'Asia/Shanghai',
          startDate: new Date('2026-11-26'),
          endDate: null,
          status: 'DRAFT',
        },
        manager: true,
      }),
    });
    jest.spyOn(service, 'get').mockResolvedValue({ id: planId } as never);
    const action = service.update(userId, planId, { name: '新计划' }, 'req_retry', {
      id: draftId,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    if (count === 1) await expect(action).resolves.toMatchObject({ id: planId });
    else await expect(action).rejects.toMatchObject({ status: 409 });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('keeps the original draft when a retry fails text review', async () => {
    const transaction = jest.fn();
    const service = new PlanService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest
          .fn()
          .mockRejectedValue(new AppException(ErrorCode.CONTENT_REJECTED, '内容未通过', 400)),
      } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'assertCanEdit').mockResolvedValue();
    await expect(
      service.update(userId, planId, { name: '违规计划' }, 'req_retry', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ response: { details: { draftId, draftSaved: true } } });
    expect(transaction).not.toHaveBeenCalled();
  });
});
