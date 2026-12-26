import { UserProfileService } from '../src/modules/user/user-profile.service';
import { FileCleanupService } from '../src/modules/file/file-cleanup.service';
import { PrismaService } from '../src/database/prisma.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';

const userId = '22222222-2222-4222-8222-222222222222';
const fileId = '11111111-1111-4111-8111-111111111111';

function profileFixture() {
  const state = { avatarUrl: null as string | null, status: 'UPLOADED' };
  const tx = {
    $queryRaw: jest
      .fn<Promise<Array<{ id: string }>>, [TemplateStringsArray, ...unknown[]]>()
      .mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    user: {
      findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
      update: jest.fn(({ data }: { data: { avatarUrl?: string | null } }) => {
        state.avatarUrl = data.avatarUrl ?? null;
        return Promise.resolve({
          id: userId,
          status: 'ACTIVE',
          nickname: null,
          bio: null,
          avatarUrl: state.avatarUrl,
        });
      }),
    },
    file: {
      findFirst: jest.fn().mockResolvedValue({ id: fileId }),
      update: jest.fn(({ data }: { data: { status: string } }) => {
        state.status = data.status;
        return Promise.resolve();
      }),
    },
  };
  const transaction = jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => {
    const before = { ...state };
    try {
      return await fn(tx);
    } catch (error) {
      Object.assign(state, before);
      throw error;
    }
  });
  const service = new UserProfileService(
    { $transaction: transaction } as unknown as PrismaService,
    {
      extractFileId: () => fileId,
      present: () => Promise.resolve(null),
    } as unknown as AvatarUrlPresenter,
    { assertTextAllowed: () => Promise.resolve() } as unknown as ContentSafetyService,
  );
  return { state, tx, service, transaction };
}

describe('avatar binding transaction (mocked persistence)', () => {
  it('saves the reference and BOUND together without approving a pending image', async () => {
    const { service, tx, state, transaction } = profileFixture();
    const result = await service.update(userId, { avatarUrl: fileId });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(state).toEqual({ avatarUrl: fileId, status: 'BOUND' });
    expect(tx.file.update).toHaveBeenCalledWith({
      where: { id: fileId },
      data: { status: 'BOUND' },
    });
    expect(result.avatarUrl).toBeNull();
    const locks = tx.$queryRaw.mock.calls.map(([sql]) => sql.join('?'));
    expect(locks[0]).toContain('FROM users');
    expect(locks[1]).toContain('FOR UPDATE OF s');
    expect(locks[2]).toContain('FROM files');
    expect(tx.file.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: fileId,
          ownerId: userId,
          deletedAt: null,
          category: 'IMAGE',
          auditStatus: { not: 'REJECTED' },
          status: { in: ['UPLOADED', 'BOUND'] },
          uploadSession: { status: 'UPLOADED' },
          deletionJob: null,
        },
      }),
    );
  });

  it('allows repeated saves of an already bound owned image', async () => {
    const { service, state } = profileFixture();
    state.status = 'BOUND';
    await service.update(userId, { avatarUrl: fileId });
    await service.update(userId, { avatarUrl: fileId });
    expect(state).toEqual({ avatarUrl: fileId, status: 'BOUND' });
  });

  it('rejects an unavailable file after acquiring locks and never resurrects it', async () => {
    const { service, tx } = profileFixture();
    tx.file.findFirst.mockResolvedValue(null);
    await expect(service.update(userId, { avatarUrl: fileId })).rejects.toMatchObject({
      status: 400,
    });
    expect(tx.file.update).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it.each(['DELETED', 'FROZEN', null])('rejects unavailable owner %s', async (status) => {
    const { service, tx } = profileFixture();
    tx.user.findUnique.mockResolvedValue(status ? { status } : null);
    await expect(service.update(userId, { avatarUrl: fileId })).rejects.toMatchObject({
      status: 401,
    });
    expect(tx.file.update).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it.each([null, '', '  '])(
    'clears avatar %p without unbinding potentially shared files',
    async (value) => {
      const { service, tx, state } = profileFixture();
      state.status = 'BOUND';
      state.avatarUrl = fileId;
      await service.update(userId, { avatarUrl: value });
      expect(state.avatarUrl).toBeNull();
      expect(tx.file.update).not.toHaveBeenCalled();
      expect(tx.file.findFirst).not.toHaveBeenCalled();
    },
  );

  it('rolls back binding when saving the user fails', async () => {
    const { service, tx, state } = profileFixture();
    tx.user.update.mockRejectedValue(new Error('database failure'));
    await expect(service.update(userId, { avatarUrl: fileId })).rejects.toThrow('database failure');
    expect(state).toEqual({ avatarUrl: null, status: 'UPLOADED' });
  });

  it.each([0, 1])('consumes the retry draft atomically (matched=%i)', async (matched) => {
    const { service, tx, state } = profileFixture();
    tx.$executeRaw.mockResolvedValue(matched);
    const update = service.update(
      userId,
      { avatarUrl: fileId },
      {
        id: '33333333-3333-4333-8333-333333333333',
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60000),
      },
    );
    if (matched) {
      await update;
      expect(state).toEqual({ avatarUrl: fileId, status: 'BOUND' });
    } else {
      await expect(update).rejects.toMatchObject({ status: 409 });
      expect(state).toEqual({ avatarUrl: null, status: 'UPLOADED' });
      expect(tx.user.update).not.toHaveBeenCalled();
    }
  });
});

describe('automatic cleanup avatar reference protection (mocked persistence)', () => {
  function fixture(referenced: boolean, changed = 1) {
    const tx = {
      $queryRaw: jest
        .fn<Promise<Array<{ id: string }>>, [TemplateStringsArray, ...unknown[]]>()
        .mockResolvedValueOnce([{ id: 'session' }])
        .mockResolvedValueOnce(referenced ? [{ id: userId }] : []),
      uploadSession: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'session',
          status: 'UPLOADED',
          file: { id: fileId },
        }),
        update: jest.fn(),
      },
      file: { updateMany: jest.fn().mockResolvedValue({ count: changed }) },
      fileDeletionJob: { create: jest.fn<void, [{ data: unknown }]>() },
    };
    const audit = { write: jest.fn() };
    const outbox = { enqueue: jest.fn() };
    const service = new FileCleanupService(
      {
        $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService,
      {} as StorageGateway,
      audit as unknown as AuditService,
      outbox as unknown as OutboxService,
    );
    return { tx, audit, outbox, service };
  }

  it('excludes UUID and legacy local URL avatar references from candidate selection and rechecks', async () => {
    const { tx, service, audit, outbox } = fixture(true);
    expect(await service.enqueueExpired()).toBe(0);
    for (const [sql] of tx.$queryRaw.mock.calls) {
      const query = sql.join('?');
      expect(query).toContain('avatar_url');
      expect(query).toContain('lower(btrim(');
      expect(query).toContain('/files/local/');
    }
    expect(tx.file.updateMany).not.toHaveBeenCalled();
    expect(tx.fileDeletionJob.create).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('still enqueues genuinely unreferenced uploaded files', async () => {
    const { service, tx, audit, outbox } = fixture(false);
    expect(await service.enqueueExpired()).toBe(1);
    const job = tx.fileDeletionJob.create.mock.calls[0][0] as { data: unknown };
    expect(job.data).toMatchObject({ fileId, reason: 'UNBOUND_24H' });
    expect(audit.write).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });

  it('does not enqueue after a concurrent bind changed the eligible file state', async () => {
    const { service, tx } = fixture(false, 0);
    expect(await service.enqueueExpired()).toBe(0);
    expect(tx.fileDeletionJob.create).not.toHaveBeenCalled();
  });

  it('still permits explicit compliance deletion of a bound avatar', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: fileId }]),
      file: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: fileId,
          status: 'BOUND',
          uploadSessionId: 'session',
        }),
        update: jest.fn(),
      },
      fileDeletionJob: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn<void, [{ data: unknown }]>(),
      },
    };
    const service = new FileCleanupService(
      {
        $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService,
      {} as StorageGateway,
      { write: jest.fn() } as unknown as AuditService,
      { enqueue: jest.fn() } as unknown as OutboxService,
    );
    await service.requestCompliance(fileId, { userId }, 'test removal', 'test_request');
    expect(tx.file.update).toHaveBeenCalledWith({
      where: { id: fileId },
      data: { status: 'DELETING' },
    });
    const job = tx.fileDeletionJob.create.mock.calls[0][0] as { data: unknown };
    expect(job.data).toMatchObject({ fileId, reason: 'COMPLIANCE' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
