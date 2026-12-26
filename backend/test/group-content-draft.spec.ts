import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { GroupService } from '../src/modules/group/group.service';

describe('M8 group creation failed-content recovery', () => {
  it('passes the complete private snapshot and stable request key before any group write', async () => {
    const transaction = jest.fn();
    const reject = new Error('content rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const service = new GroupService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    const body = { name: '测试圈子', description: '待修改说明', tags: ['标签'] };
    for (let attempt = 0; attempt < 2; attempt += 1)
      await expect(
        service.create('11111111-1111-4111-8111-111111111111', body, 'req_create', 'same.key'),
      ).rejects.toBe(reject);
    expect(transaction).not.toHaveBeenCalled();
    expect(assertTextAllowed).toHaveBeenCalledTimes(2);
    const calls = assertTextAllowed.mock.calls as unknown as Array<
      [string, number, string, { requestKey: string; snapshot: unknown }]
    >;
    expect(calls[0][3]).toMatchObject({
      kind: 'GROUP_EDIT',
      snapshot: {
        name: '测试圈子',
        description: '待修改说明',
        tags: ['标签'],
        visibility: 'PRIVATE',
        joinPolicy: 'APPROVAL',
        showMemberList: false,
        coverFileId: null,
      },
    });
    expect(calls[0][3].requestKey).toBe(calls[1][3].requestKey);
  });

  it('does not review or save an edit draft for a non-member', async () => {
    const assertTextAllowed = jest.fn();
    const transaction = jest.fn();
    const service = new GroupService(
      {
        group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
        groupMember: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: transaction,
      } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'restoreExpired').mockResolvedValue();
    await expect(
      service.update(
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
        { name: '违规名称' },
        'req_1',
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('passes the authorized group edit as a private draft before writing', async () => {
    const reject = new Error('content rejected');
    const assertTextAllowed = jest.fn().mockRejectedValue(reject);
    const transaction = jest.fn();
    const userId = '11111111-1111-4111-8111-111111111111';
    const groupId = '22222222-2222-4222-8222-222222222222';
    const service = new GroupService(
      {
        group: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
        groupMember: {
          findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: 'OWNER' }),
        },
        $transaction: transaction,
      } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      { assertTextAllowed } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'restoreExpired').mockResolvedValue();
    await expect(service.update(userId, groupId, { name: '违规名称' }, 'req_2')).rejects.toBe(
      reject,
    );
    expect(transaction).not.toHaveBeenCalled();
    expect(assertTextAllowed).toHaveBeenCalledWith(userId, 3, '违规名称', {
      kind: 'GROUP_EDIT',
      targetId: groupId,
      snapshot: { name: '违规名称' },
    });
  });

  it.each([1, 0])(
    'consumes a retry draft inside the group transaction (delete count %i)',
    async (count) => {
      const group = {
        id: '22222222-2222-4222-8222-222222222222',
        status: 'ACTIVE',
        name: '旧名称',
        description: null,
        visibility: 'PRIVATE',
        joinPolicy: 'APPROVAL',
        showMemberList: false,
        coverFileId: null,
        tags: [],
      };
      const update = jest.fn().mockResolvedValue({ ...group, name: '新名称' });
      const execute = jest.fn().mockResolvedValue(count);
      const tx = {
        $queryRaw: jest.fn(),
        $executeRaw: execute,
        group: { findUnique: jest.fn().mockResolvedValue(group), update },
        groupMember: {
          findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: 'OWNER' }),
        },
      };
      const transaction = jest.fn(async (action: (client: typeof tx) => Promise<unknown>) =>
        action(tx),
      );
      const safety = { assertTextAllowed: jest.fn().mockResolvedValue(undefined) };
      const service = new GroupService(
        { $transaction: transaction } as unknown as PrismaService,
        { write: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
        { enqueue: jest.fn().mockResolvedValue(undefined) } as unknown as OutboxService,
        {} as AvatarUrlPresenter,
        safety as unknown as ContentSafetyService,
      );
      jest.spyOn(service, 'assertCanEdit').mockResolvedValue();
      jest.spyOn(service, 'get').mockResolvedValue({ id: group.id } as never);
      const action = service.update(
        '11111111-1111-4111-8111-111111111111',
        group.id,
        { name: '新名称' },
        'req_retry',
        {
          id: '33333333-3333-4333-8333-333333333333',
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      );
      if (count === 1) await expect(action).resolves.toMatchObject({ id: group.id });
      else await expect(action).rejects.toMatchObject({ status: 409 });
      expect(safety.assertTextAllowed).toHaveBeenCalledWith(
        expect.any(String),
        3,
        '新名称',
        undefined,
      );
      expect(execute).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(count);
    },
  );

  it('retains the same edit draft when a retry is rejected by text review', async () => {
    const transaction = jest.fn();
    const service = new GroupService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      {
        assertTextAllowed: jest
          .fn()
          .mockRejectedValue(new AppException(ErrorCode.CONTENT_REJECTED, '内容未通过', 400)),
      } as unknown as ContentSafetyService,
    );
    jest.spyOn(service, 'assertCanEdit').mockResolvedValue();
    await expect(
      service.update(
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
        { name: '违规名称' },
        'req_retry',
        {
          id: '33333333-3333-4333-8333-333333333333',
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      ),
    ).rejects.toMatchObject({
      response: { details: { draftId: '33333333-3333-4333-8333-333333333333', draftSaved: true } },
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([1, 0])(
    'creates a group only after consuming its creation draft (delete count %i)',
    async (count) => {
      const userId = '11111111-1111-4111-8111-111111111111';
      const groupId = '22222222-2222-4222-8222-222222222222';
      const create = jest.fn().mockResolvedValue({ id: groupId });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: userId, status: 'ACTIVE' }]),
        $executeRaw: jest.fn().mockResolvedValue(count),
        group: { findUnique: jest.fn().mockResolvedValue(null), create },
        groupMember: { create: jest.fn().mockResolvedValue({}) },
      };
      const transaction = jest.fn(async (action: (client: typeof tx) => Promise<unknown>) =>
        action(tx),
      );
      const safety = { assertTextAllowed: jest.fn().mockResolvedValue(undefined) };
      const service = new GroupService(
        { $transaction: transaction } as unknown as PrismaService,
        { write: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
        { enqueue: jest.fn().mockResolvedValue(undefined) } as unknown as OutboxService,
        {} as AvatarUrlPresenter,
        safety as unknown as ContentSafetyService,
      );
      jest.spyOn(service, 'get').mockResolvedValue({ id: groupId } as never);
      const action = service.create(
        userId,
        { name: '新圈子' },
        'req_retry',
        'draft_33333333-3333-4333-8333-333333333333',
        {
          id: '33333333-3333-4333-8333-333333333333',
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      );
      if (count === 1) await expect(action).resolves.toMatchObject({ id: groupId });
      else await expect(action).rejects.toMatchObject({ status: 409 });
      expect(safety.assertTextAllowed).toHaveBeenCalledWith(userId, 3, '新圈子', undefined);
      expect(create).toHaveBeenCalledTimes(count);
    },
  );

  it('retains the creation draft when a retry fails text review', async () => {
    const transaction = jest.fn();
    const service = new GroupService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AuditService,
      {} as OutboxService,
      {} as AvatarUrlPresenter,
      {
        assertTextAllowed: jest
          .fn()
          .mockRejectedValue(new AppException(ErrorCode.CONTENT_REJECTED, '内容未通过', 400)),
      } as unknown as ContentSafetyService,
    );
    await expect(
      service.create(
        '11111111-1111-4111-8111-111111111111',
        { name: '违规圈子' },
        'req_retry',
        'draft_33333333-3333-4333-8333-333333333333',
        {
          id: '33333333-3333-4333-8333-333333333333',
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      ),
    ).rejects.toMatchObject({ response: { details: { draftSaved: true } } });
    expect(transaction).not.toHaveBeenCalled();
  });
});
