import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { TemplateService } from '../src/modules/template/template.service';
import { TemplateController } from '../src/modules/template/template.controller';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import type { RequestWithId } from '../src/common/http/request-id.middleware';

describe('M8 template creation failed-content recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const categoryId = '22222222-2222-4222-8222-222222222222';
  const groupId = '33333333-3333-4333-8333-333333333333';
  const body = {
    scope: 'PERSONAL' as const,
    categoryId,
    activityType: 'CHECKIN' as const,
    name: '学习模板',
    description: '待修改说明',
    titleTemplate: '每日学习',
  };

  function setup(category: string | null, groupRole = 'OWNER') {
    const transaction = jest.fn();
    const db = {
      templateCategory: {
        findUnique: jest.fn().mockResolvedValue(category ? { status: category } : null),
      },
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: groupRole }),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    const reject = new Error('text rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const service = new TemplateService(
      db,
      {} as ActivityService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    return { service, transaction, assertTextAllowed, reject };
  }

  it('does not call WeChat for a missing category', async () => {
    const { service, transaction, assertTextAllowed } = setup(null);
    await expect(service.create(userId, body, 'req_1', 'same.key')).rejects.toMatchObject({
      status: 404,
    });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not call WeChat for a group member without template management permission', async () => {
    const { service, transaction, assertTextAllowed } = setup('ACTIVE', 'MEMBER');
    await expect(
      service.create(userId, { ...body, scope: 'GROUP', groupId }, 'req_1', 'same.key'),
    ).rejects.toMatchObject({ status: 403 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('passes the whole private template snapshot and stable key before any write', async () => {
    const { service, transaction, assertTextAllowed, reject } = setup('ACTIVE');
    for (let attempt = 0; attempt < 2; attempt += 1)
      await expect(service.create(userId, body, 'req_2', 'same.key')).rejects.toBe(reject);
    expect(transaction).not.toHaveBeenCalled();
    const calls = assertTextAllowed.mock.calls as unknown as Array<
      [string, number, string, { requestKey: string; snapshot: unknown; kind: string }]
    >;
    expect(calls).toHaveLength(2);
    expect(calls[0][3]).toMatchObject({ kind: 'TEMPLATE_EDIT', snapshot: body });
    expect(calls[0][3].requestKey).toBe(calls[1][3].requestKey);
  });
});

describe('M8 template update failed-content recovery', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const id = '44444444-4444-4444-8444-444444444444';
  const body = { name: '修改后的名称', description: '待修改说明' };

  function setup(row: Record<string, unknown> | null, groupRole = 'OWNER') {
    const transaction = jest.fn();
    const db = {
      activityTemplate: { findUnique: jest.fn().mockResolvedValue(row) },
      templateCategory: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: {
        findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: groupRole }),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    const reject = new Error('text rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const service = new TemplateService(
      db,
      {} as ActivityService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    return { service, transaction, assertTextAllowed, reject };
  }

  it('hides a personal template owned by another user before review', async () => {
    const { service, transaction, assertTextAllowed } = setup({
      scope: 'PERSONAL',
      status: 'ACTIVE',
      ownerUserId: 'another',
      ownerGroupId: null,
    });
    await expect(service.update(userId, id, body, 'req_1')).rejects.toMatchObject({ status: 404 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a group member without management permission before review', async () => {
    const { service, transaction, assertTextAllowed } = setup(
      { scope: 'GROUP', status: 'ACTIVE', ownerGroupId: 'group-id' },
      'MEMBER',
    );
    await expect(service.update(userId, id, body, 'req_1')).rejects.toMatchObject({ status: 403 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('passes the target and complete update snapshot on review failure', async () => {
    const { service, transaction, assertTextAllowed, reject } = setup({
      scope: 'PERSONAL',
      status: 'ACTIVE',
      ownerUserId: userId,
      ownerGroupId: null,
    });
    await expect(service.update(userId, id, body, 'req_2')).rejects.toBe(reject);
    expect(transaction).not.toHaveBeenCalled();
    expect(assertTextAllowed).toHaveBeenCalledWith(userId, 3, body.name, {
      kind: 'TEMPLATE_EDIT',
      targetId: id,
      snapshot: body,
    });
  });
});

describe('M8 template update draft retry', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const id = '44444444-4444-4444-8444-444444444444';
  const draftId = '55555555-5555-4555-8555-555555555555';
  const row = {
    id,
    scope: 'PERSONAL',
    status: 'ACTIVE',
    ownerUserId: userId,
    ownerGroupId: null,
    name: '原模板',
    description: null,
    titleTemplate: '原标题',
    categoryId: 'category-id',
    activityType: 'CHECKIN',
    ruleSnapshot: {},
  };

  it('keeps the draft and original template when review fails', async () => {
    const db = {
      activityTemplate: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const reject = new Error('review failed');
    const safety = { assertTextAllowed: jest.fn().mockRejectedValue(reject) };
    const service = new TemplateService(
      db,
      {} as ActivityService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      safety as unknown as ContentSafetyService,
    );
    await expect(
      service.update(userId, id, { name: '新模板' }, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toBe(reject);
    expect((db as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(userId, 3, '新模板', undefined);
  });

  it('rejects a stale draft version before changing the template', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      activityTemplate: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn() },
    };
    const db = {
      activityTemplate: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new TemplateService(
      db,
      {} as ActivityService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    await expect(
      service.update(userId, id, { name: '新模板' }, 'req', {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.activityTemplate.update).not.toHaveBeenCalled();
  });
});

describe('M8 template creation draft retry', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const draftId = '55555555-5555-4555-8555-555555555555';
  const creationKey = 'original.key';
  const body = {
    scope: 'PERSONAL' as const,
    categoryId: '22222222-2222-4222-8222-222222222222',
    activityType: 'CHECKIN' as const,
    name: '修改后的模板',
    titleTemplate: '新的标题',
  };
  const request = { authUser: { id: userId }, requestId: 'req_1' } as RequestWithId;

  it('retains the original idempotency key when editing and retrying', async () => {
    const detail = jest.fn().mockResolvedValue({
      kind: 'TEMPLATE_EDIT',
      targetId: null,
      snapshot: { ...body, creationKey },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const drafts = { detail, replaceTemplateCreate: jest.fn() };
    const templates = {
      assertCanCreate: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'created' }),
    };
    const controller = new TemplateController(
      templates as unknown as TemplateService,
      drafts as unknown as ContentSafetyDraftService,
    );
    await controller.editCreateDraft({ draftId }, body, request);
    expect(drafts.replaceTemplateCreate).toHaveBeenCalledWith(userId, draftId, {
      ...body,
      creationKey,
    });
    await controller.retryCreateDraft({ draftId }, request);
    expect(templates.create).toHaveBeenCalledWith(
      userId,
      body,
      'req_1',
      creationKey,
      expect.objectContaining({ id: draftId }),
    );
  });

  it('rejects an old draft without the original key', async () => {
    const controller = new TemplateController(
      {} as TemplateService,
      {
        detail: jest
          .fn()
          .mockResolvedValue({ kind: 'TEMPLATE_EDIT', targetId: null, snapshot: body }),
      } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('rejects a stale version before creating a template', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      activityTemplate: { findUnique: jest.fn(), create: jest.fn() },
    };
    const db = {
      templateCategory: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const service = new TemplateService(
      db,
      {} as ActivityService,
      {} as ActivityRulePolicy,
      {} as AuditService,
      {} as OutboxService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    await expect(
      service.create(userId, body, 'req_1', creationKey, {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.activityTemplate.create).not.toHaveBeenCalled();
  });
});
