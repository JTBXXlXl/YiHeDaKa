import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { GroupService } from '../src/modules/group/group.service';

describe('group management reason safety', () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const groupId = '22222222-2222-4222-8222-222222222222';
  const targetId = '33333333-3333-4333-8333-333333333333';

  function setup(targetStatus: 'ACTIVE' | 'DISABLED', safetyError = new Error('review rejected')) {
    const update = jest.fn();
    const create = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 'actor-member', role: 'OWNER', status: 'ACTIVE' })
          .mockResolvedValueOnce({ id: 'target-member', role: 'MEMBER', status: targetStatus }),
        update,
      },
      groupManagementLog: { create, findFirst: jest.fn() },
    } as unknown as Prisma.TransactionClient;
    const db = {
      $transaction: jest.fn((callback: (client: Prisma.TransactionClient) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    } as unknown as PrismaService;
    const groups = { restoreExpired: jest.fn() } as unknown as GroupService;
    const assertTextAllowed = jest.fn().mockRejectedValue(safetyError);
    const safety = { assertTextAllowed } as unknown as ContentSafetyService;
    const service = new GroupManagementService(
      db,
      groups,
      {} as AuditService,
      {} as OutboxService,
      {} as ActivityGroupLifecycleService,
      safety,
    );
    return { service, assertTextAllowed, update, create, tx, safetyError };
  }

  it.each([
    ['remove', 'ACTIVE'],
    ['disable', 'ACTIVE'],
    ['enable', 'DISABLED'],
  ] as const)('does not write when %s reason is rejected', async (operation, status) => {
    const { service, assertTextAllowed, update, create, safetyError } = setup(status);
    const request =
      operation === 'remove'
        ? service.remove(actorId, groupId, targetId, 'request', 'reason')
        : operation === 'disable'
          ? service.disable(actorId, groupId, targetId, 'request', 'reason')
          : service.enable(actorId, groupId, targetId, 'request', 'reason');
    await expect(request).rejects.toBe(safetyError);
    expect(assertTextAllowed).toHaveBeenCalledWith(
      actorId,
      3,
      'reason',
      expect.objectContaining({
        kind: 'GROUP_MANAGEMENT',
        targetId: groupId,
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
        snapshot: expect.objectContaining({ action: operation.toUpperCase() }) as unknown,
      }),
    );
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('does not review an already disabled member with the same reason', async () => {
    const { service, assertTextAllowed, tx } = setup('DISABLED');
    (tx.groupManagementLog.findFirst as jest.Mock).mockResolvedValue({ reason: 'reason' });
    await expect(
      service.disable(actorId, groupId, targetId, 'request', 'reason'),
    ).resolves.toMatchObject({
      memberStatus: 'DISABLED',
    });
    expect(assertTextAllowed).not.toHaveBeenCalled();
  });
});
