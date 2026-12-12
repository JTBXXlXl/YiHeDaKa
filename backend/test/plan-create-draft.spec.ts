import { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupPlanController } from '../src/modules/plan/plan.controller';
import { PlanService } from '../src/modules/plan/plan.service';

describe('M8 plan creation draft retry', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const groupId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const planId = '44444444-4444-4444-8444-444444444444';
  const request = { authUser: { id: userId }, requestId: 'req_retry' } as RequestWithId;

  it('passes a valid owned snapshot to the existing creation flow', async () => {
    const create = jest.fn().mockResolvedValue({ id: planId });
    const detail = jest.fn().mockResolvedValue({
      kind: 'PLAN_EDIT',
      targetId: null,
      snapshot: { groupId, name: '新计划', startDate: '2026-11-26' },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const controller = new GroupPlanController(
      { create } as unknown as PlanService,
      { detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ groupId, draftId }, request)).resolves.toEqual({
      id: planId,
    });
    expect(detail).toHaveBeenCalledWith(userId, draftId);
    expect(create).toHaveBeenCalledWith(
      userId,
      groupId,
      { name: '新计划', startDate: '2026-11-26' },
      'req_retry',
      `draft_${draftId}`,
      expect.objectContaining({ id: draftId }),
    );
  });

  it.each([
    { groupId: '55555555-5555-4555-8555-555555555555', name: '新计划', startDate: '2026-11-26' },
    { groupId, name: '新计划', startDate: '2026-11-26', extra: 'unsafe' },
    { groupId, name: '新计划', startDate: 'bad-date' },
  ])('hides wrong-group or invalid snapshots', async (snapshot) => {
    const create = jest.fn();
    const controller = new GroupPlanController(
      { create } as unknown as PlanService,
      {
        detail: jest.fn().mockResolvedValue({ kind: 'PLAN_EDIT', targetId: null, snapshot }),
      } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ groupId, draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([1, 0])('creates only after consuming the matching draft (count %i)', async (count) => {
    const plan = {
      id: planId,
      groupId,
      status: 'DRAFT',
      name: '新计划',
      goal: null,
      timezone: 'Asia/Shanghai',
      startDate: new Date('2026-11-26'),
      endDate: null,
      ruleVersion: 1,
      ruleEffectiveAt: new Date(),
    };
    const create = jest.fn().mockResolvedValue(plan);
    const execute = jest.fn().mockResolvedValue(1);
    execute.mockResolvedValueOnce(count);
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: execute,
      plan: {
        findUnique: jest.fn().mockResolvedValue(null),
        create,
        findUniqueOrThrow: jest.fn().mockResolvedValue(plan),
      },
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: 'OWNER' }) },
      activity: { findMany: jest.fn().mockResolvedValue([]) },
      planRuleVersion: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const transaction = jest.fn(async (action: (client: typeof tx) => Promise<unknown>) =>
      action(tx),
    );
    const db = {
      $transaction: transaction,
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: 'OWNER' }) },
    };
    const service = new PlanService(
      db as unknown as PrismaService,
      { write: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      { enqueue: jest.fn().mockResolvedValue(undefined) } as unknown as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'get').mockResolvedValue({ id: planId } as never);
    const action = service.create(
      userId,
      groupId,
      { name: '新计划', startDate: '2026-11-26' },
      'req_retry',
      `draft_${draftId}`,
      {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    );
    if (count === 1) await expect(action).resolves.toMatchObject({ id: planId });
    else await expect(action).rejects.toMatchObject({ status: 409 });
    expect(create).toHaveBeenCalledTimes(count);
  });
});
