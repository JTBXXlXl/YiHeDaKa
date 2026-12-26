import { Prisma, UserStatus } from '@prisma/client';
import { AppException } from '../src/common/errors/app.exception';
import { lockUserIdentities, requireActiveIdentity } from '../src/common/db/lock-user-identities';

describe('management identity coordination', () => {
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('locks a canonical, deduplicated set in deterministic row order', async () => {
    const query = jest.fn().mockResolvedValue([{ id: first, status: 'ACTIVE' }]);
    const tx = { $queryRaw: query } as unknown as Prisma.TransactionClient;
    await lockUserIdentities(tx, [second, first.toUpperCase(), first]);
    const calls = query.mock.calls as unknown as Array<[TemplateStringsArray, Prisma.Sql]>;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].join('?')).toContain('ORDER BY id FOR UPDATE');
    expect(calls[0][1].values).toEqual([first, second]);
    expect(calls[0][1].sql).toContain('::uuid');
  });

  it('does not issue SQL for an empty participant list', async () => {
    const query = jest.fn();
    expect(
      await lockUserIdentities({ $queryRaw: query } as unknown as Prisma.TransactionClient, []),
    ).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('accepts a locked active identity including an uppercase UUID input', () => {
    expect(() =>
      requireActiveIdentity([{ id: first, status: UserStatus.ACTIVE }], first.toUpperCase()),
    ).not.toThrow();
  });

  it.each([UserStatus.DISABLED, UserStatus.DELETED])('rejects a locked %s identity', (status) => {
    expect(() => requireActiveIdentity([{ id: first, status }], first)).toThrow(AppException);
  });

  it('does not authorize a missing user using another locked user', () => {
    expect(() => requireActiveIdentity([{ id: first, status: UserStatus.ACTIVE }], second)).toThrow(
      AppException,
    );
  });
});
