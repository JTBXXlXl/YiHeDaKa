import { HttpStatus } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

export interface LockedUserIdentity {
  id: string;
  status: UserStatus;
}

/** Shared by deletion and identity writers. Sort all participants before locking;
 * read blockers after this statement under READ COMMITTED, not a stale snapshot.
 * Group operations lock the group first; deletion never locks group rows.
 */
export async function lockUserIdentities(
  tx: Prisma.TransactionClient,
  userIds: string[],
): Promise<LockedUserIdentity[]> {
  const ids = [...new Set(userIds.map((id) => id.toLowerCase()))].sort();
  if (!ids.length) return [];
  return tx.$queryRaw<LockedUserIdentity[]>`
    SELECT id, status FROM users
    WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id FOR UPDATE`;
}

export function requireActiveIdentity(users: LockedUserIdentity[], userId: string): void {
  if (
    !users.some(
      (user) => user.id.toLowerCase() === userId.toLowerCase() && user.status === UserStatus.ACTIVE,
    )
  )
    throw new AppException(
      ErrorCode.RESOURCE_NOT_FOUND,
      '用户不存在或不可用',
      HttpStatus.NOT_FOUND,
    );
}
