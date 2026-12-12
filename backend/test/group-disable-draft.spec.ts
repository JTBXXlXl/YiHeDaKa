import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupManagementController } from '../src/modules/group/group-management.controller';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { GroupService } from '../src/modules/group/group.service';

describe('M8 group member disable failure draft', () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const groupId = '22222222-2222-4222-8222-222222222222';
  const targetUserId = '33333333-3333-4333-8333-333333333333';
  const draftId = '44444444-4444-4444-8444-444444444444';
  const path = { id: groupId, userId: targetUserId, draftId };
  const request = { authUser: { id: actorId }, requestId: 'http-request' } as RequestWithId;
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');
  const snapshot = { action: 'DISABLE', groupId, targetUserId, reason: '旧原因', until: null };
  const draft = (value: unknown = snapshot, targetId = groupId) => ({
    id: draftId,
    kind: 'GROUP_MANAGEMENT',
    targetId,
    snapshot: value,
    updatedAt,
    expiresAt,
  });

  it('preserves the original group and member when editing the reason', async () => {
    const replaceGroupManagement = jest.fn().mockResolvedValue(undefined);
    const detail = jest.fn().mockResolvedValue(draft());
    const controller = new GroupManagementController(
      {
        assertCanDisable: jest.fn().mockResolvedValue(undefined),
      } as unknown as GroupManagementService,
      { detail, replaceGroupManagement } as unknown as ContentSafetyDraftService,
    );
    await controller.updateDisableDraft(path, { reason: '新原因' }, request);
    expect(replaceGroupManagement).toHaveBeenCalledWith(actorId, draftId, groupId, {
      action: 'DISABLE',
      groupId,
      targetUserId,
      reason: '新原因',
      until: null,
    });
  });

  it('retries with the stored draft version', async () => {
    const disable = jest.fn().mockResolvedValue({ memberStatus: 'DISABLED' });
    const controller = new GroupManagementController(
      { disable } as unknown as GroupManagementService,
      { detail: jest.fn().mockResolvedValue(draft()) } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDisableDraft(path, request);
    expect(disable).toHaveBeenCalledWith(
      actorId,
      groupId,
      targetUserId,
      'http-request',
      '旧原因',
      undefined,
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([
    draft(snapshot, '55555555-5555-4555-8555-555555555555'),
    draft({ ...snapshot, targetUserId: '55555555-5555-4555-8555-555555555555' }),
    draft({ ...snapshot, action: 'ENABLE' }),
    draft({ ...snapshot, reason: '' }),
  ])('rejects wrong target or malformed drafts before changing membership', async (value) => {
    const disable = jest.fn();
    const controller = new GroupManagementController(
      { disable } as unknown as GroupManagementService,
      { detail: jest.fn().mockResolvedValue(value) } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDisableDraft(path, request)).rejects.toHaveProperty('status');
    expect(disable).not.toHaveBeenCalled();
  });

  it('rejects a stale draft version before writing member status', async () => {
    const update = jest.fn();
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), groupMember: { update } };
    const db = {
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new GroupManagementService(
      db,
      { restoreExpired: jest.fn().mockResolvedValue(undefined) } as unknown as GroupService,
      {} as AuditService,
      {} as OutboxService,
      {} as ActivityGroupLifecycleService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    Object.assign(service, {
      lock: jest.fn().mockResolvedValue(undefined),
      actor: jest.fn().mockResolvedValue({ actor: { role: 'OWNER' } }),
      assertManager: jest.fn().mockResolvedValue(undefined),
      target: jest.fn().mockResolvedValue({ id: 'member', role: 'MEMBER', status: 'ACTIVE' }),
    });
    await expect(
      service.disable(actorId, groupId, targetUserId, 'http-request', '新原因', undefined, {
        id: draftId,
        updatedAt,
        expiresAt,
      }),
    ).rejects.toHaveProperty('status', 409);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['REMOVE', 'ENABLE'] as const)(
    'edits and retries a %s reason without changing its target',
    async (action) => {
      const actionDraft = draft({ action, groupId, targetUserId, reason: '旧原因' });
      const replaceGroupManagement = jest.fn().mockResolvedValue(undefined);
      const detail = jest.fn().mockResolvedValue(actionDraft);
      const operation = jest.fn().mockResolvedValue({});
      const controller = new GroupManagementController(
        {
          assertCanManageMemberAction: jest.fn().mockResolvedValue(undefined),
          remove: operation,
          enable: operation,
        } as unknown as GroupManagementService,
        { detail, replaceGroupManagement } as unknown as ContentSafetyDraftService,
      );
      if (action === 'REMOVE') {
        await controller.updateRemoveDraft(path, { reason: '新原因' }, request);
        await controller.retryRemoveDraft(path, request);
      } else {
        await controller.updateEnableDraft(path, { reason: '新原因' }, request);
        await controller.retryEnableDraft(path, request);
      }
      expect(replaceGroupManagement).toHaveBeenCalledWith(actorId, draftId, groupId, {
        action,
        groupId,
        targetUserId,
        reason: '新原因',
      });
      expect(operation).toHaveBeenCalledWith(
        actorId,
        groupId,
        targetUserId,
        'http-request',
        '旧原因',
        { id: draftId, updatedAt, expiresAt },
      );
    },
  );

  it.each(['REMOVE', 'ENABLE'] as const)(
    'rejects a %s draft for a different member',
    async (action) => {
      const operation = jest.fn();
      const otherDraft = draft({
        action,
        groupId,
        targetUserId: '55555555-5555-4555-8555-555555555555',
        reason: '原因',
      });
      const drafts = {
        detail: jest.fn().mockResolvedValue(otherDraft),
      } as unknown as ContentSafetyDraftService;
      const controller = new GroupManagementController(
        { remove: operation, enable: operation } as unknown as GroupManagementService,
        drafts,
      );
      const retry =
        action === 'REMOVE'
          ? controller.retryRemoveDraft(path, request)
          : controller.retryEnableDraft(path, request);
      await expect(retry).rejects.toHaveProperty('status');
      expect(operation).not.toHaveBeenCalled();
    },
  );
});
