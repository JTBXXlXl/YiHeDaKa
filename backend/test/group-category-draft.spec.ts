import { GroupMemberCategoryService } from '../src/modules/group/group-member-category.service';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

const actor = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const draftId = '33333333-3333-4333-8333-333333333333';

describe('M8 category name recovery', () => {
  const check = jest.fn();
  const detail = jest.fn();
  const replace = jest.fn();
  const transaction = jest.fn();
  const auditWrite = jest.fn();
  const enqueue = jest.fn();
  const db = {
    group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
    groupMember: { findUnique: jest.fn().mockResolvedValue({ role: 'OWNER', status: 'ACTIVE' }) },
    $transaction: transaction,
  } as unknown as PrismaService;
  const service = new GroupMemberCategoryService(
    db,
    { write: auditWrite } as unknown as AuditService,
    { enqueue } as unknown as OutboxService,
    { assertTextAllowed: check } as unknown as ContentSafetyService,
    { detail, replaceCategoryEdit: replace } as unknown as ContentSafetyDraftService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    db.group.findUnique = jest.fn().mockResolvedValue({ status: 'ACTIVE' });
    db.groupMember.findUnique = jest.fn().mockResolvedValue({ role: 'OWNER', status: 'ACTIVE' });
  });

  it('saves a private category draft before a rejected create', async () => {
    const rejected = new Error('risky');
    check.mockRejectedValue(rejected);
    await expect(service.create(actor, groupId, '  new name  ', 'req')).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      actor,
      3,
      'new name',
      expect.objectContaining({
        kind: 'CATEGORY_EDIT',
        targetId: groupId,
        snapshot: { name: 'new name' },
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('hides a draft belonging to another group', async () => {
    detail.mockResolvedValue({ kind: 'CATEGORY_EDIT', targetId: actor, snapshot: { name: 'old' } });
    await expect(service.retryCreateDraft(actor, groupId, draftId, 'req')).rejects.toMatchObject({
      status: 404,
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('keeps the group fixed and normalizes the edited name', async () => {
    detail.mockResolvedValue({
      kind: 'CATEGORY_EDIT',
      targetId: groupId,
      snapshot: { name: 'old' },
    });
    await service.updateCreateDraft(actor, groupId, draftId, '  new name  ');
    expect(replace).toHaveBeenCalledWith(actor, draftId, groupId, { name: 'new name' });
  });

  it('rechecks current permission and WeChat text on retry', async () => {
    const stopped = new Error('transaction reached');
    detail.mockResolvedValue({
      kind: 'CATEGORY_EDIT',
      targetId: groupId,
      snapshot: { name: 'new name' },
      id: draftId,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    check.mockResolvedValue(undefined);
    transaction.mockRejectedValue(stopped);
    await expect(service.retryCreateDraft(actor, groupId, draftId, 'req')).rejects.toBe(stopped);
    expect(check).toHaveBeenCalledWith(actor, 3, 'new name', undefined);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('consumes the draft and creates one category with audit and outbox', async () => {
    const updatedAt = new Date();
    detail.mockResolvedValue({
      kind: 'CATEGORY_EDIT',
      targetId: groupId,
      snapshot: { name: 'new name' },
      id: draftId,
      updatedAt,
      expiresAt: new Date(Date.now() + 60_000),
    });
    check.mockResolvedValue(undefined);
    const executeRaw = jest.fn().mockResolvedValue(1);
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([]) // lock group
      .mockResolvedValueOnce([]) // no existing category
      .mockResolvedValueOnce([{ id: draftId, name: 'new name' }]);
    const tx = {
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: { findUnique: jest.fn().mockResolvedValue({ role: 'OWNER', status: 'ACTIVE' }) },
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
    };
    transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    await expect(service.retryCreateDraft(actor, groupId, draftId, 'req')).resolves.toMatchObject({
      name: 'new name',
    });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect(auditWrite).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('rejects a changed draft before creating a category', async () => {
    detail.mockResolvedValue({
      kind: 'CATEGORY_EDIT',
      targetId: groupId,
      snapshot: { name: 'new name' },
      id: draftId,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    check.mockResolvedValue(undefined);
    const queryRaw = jest.fn().mockResolvedValue([]);
    const tx = {
      group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      groupMember: { findUnique: jest.fn().mockResolvedValue({ role: 'OWNER', status: 'ACTIVE' }) },
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: queryRaw,
    };
    transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    await expect(service.retryCreateDraft(actor, groupId, draftId, 'req')).rejects.toMatchObject({
      status: 409,
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(auditWrite).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
