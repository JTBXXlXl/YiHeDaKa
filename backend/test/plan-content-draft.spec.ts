import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { PlanService } from '../src/modules/plan/plan.service';

describe('M8 plan creation failed-content recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const groupId = '22222222-2222-4222-8222-222222222222';
  const body = { name: '  学习计划  ', goal: ' 每天阅读 ', startDate: '2026-11-26' };

  function setup(role: string | null, rejected = false) {
    const transaction = jest.fn();
    const db = {
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest.fn().mockResolvedValue(role ? { status: 'ACTIVE', role } : null),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    const failure = new Error('text rejected');
    const assertTextAllowed = rejected
      ? jest.fn().mockRejectedValue(failure)
      : jest.fn().mockResolvedValue(undefined);
    const service = new PlanService(
      db,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed,
      } as unknown as ContentSafetyService,
    );
    return { service, db, transaction, assertTextAllowed, failure };
  }

  it('does not call WeChat or save a draft for a non-member', async () => {
    const { service, transaction, assertTextAllowed } = setup(null);
    await expect(service.create(userId, groupId, body, 'req_1', 'same.key')).rejects.toMatchObject({
      status: 404,
    });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('passes a complete private snapshot and stable key before any plan write', async () => {
    const { service, transaction, assertTextAllowed, failure } = setup('OWNER', true);
    for (let attempt = 0; attempt < 2; attempt += 1)
      await expect(service.create(userId, groupId, body, 'req_2', 'same.key')).rejects.toBe(
        failure,
      );
    expect(transaction).not.toHaveBeenCalled();
    expect(assertTextAllowed).toHaveBeenCalledTimes(2);
    const calls = assertTextAllowed.mock.calls as unknown as Array<
      [string, number, string, { requestKey: string; snapshot: unknown; kind: string }]
    >;
    expect(calls[0][3]).toMatchObject({
      kind: 'PLAN_EDIT',
      snapshot: {
        groupId,
        name: '学习计划',
        goal: '每天阅读',
        timezone: 'Asia/Shanghai',
        startDate: '2026-11-26',
        endDate: null,
      },
    });
    expect(calls[0][3].requestKey).toBe(calls[1][3].requestKey);
  });

  it.each([
    { role: null, status: 'PUBLISHED', expectedStatus: 404 },
    { role: 'MEMBER', status: 'PUBLISHED', expectedStatus: 403 },
    { role: 'OWNER', status: 'ENDED', expectedStatus: 409 },
  ])(
    'does not review a plan edit without current write access',
    async ({ role, status, expectedStatus }) => {
      const { service, db, transaction, assertTextAllowed } = setup(role);
      (db as unknown as { plan: { findUnique: jest.Mock } }).plan = {
        findUnique: jest.fn().mockResolvedValue({ groupId, creatorId: userId, status }),
      };
      await expect(
        service.update(
          userId,
          '33333333-3333-4333-8333-333333333333',
          { name: '违规名称' },
          'req_edit',
        ),
      ).rejects.toMatchObject({ status: expectedStatus });
      expect(assertTextAllowed).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('passes the authorized plan edit as a private snapshot before writing', async () => {
    const { service, db, transaction, assertTextAllowed, failure } = setup('OWNER', true);
    (db as unknown as { plan: { findUnique: jest.Mock } }).plan = {
      findUnique: jest.fn().mockResolvedValue({ groupId, creatorId: userId, status: 'PUBLISHED' }),
    };
    const planId = '33333333-3333-4333-8333-333333333333';
    await expect(service.update(userId, planId, { name: '违规名称' }, 'req_edit')).rejects.toBe(
      failure,
    );
    expect(transaction).not.toHaveBeenCalled();
    expect(assertTextAllowed).toHaveBeenCalledWith(userId, 3, '违规名称', {
      kind: 'PLAN_EDIT',
      targetId: planId,
      snapshot: { name: '违规名称' },
    });
  });
});
