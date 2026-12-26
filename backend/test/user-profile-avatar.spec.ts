import { UserProfileService } from '../src/modules/user/user-profile.service';
import { PrismaService } from '../src/database/prisma.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';

describe('avatar profile update', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const ownerId = '22222222-2222-4222-8222-222222222222';
  const allowSafety = {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService;

  it('binds an owned pending image without approving it', async () => {
    const update = jest.fn().mockResolvedValue({
      id: ownerId,
      status: 'ACTIVE',
      nickname: null,
      avatarUrl: id,
      bio: null,
    });
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      file: { findFirst: jest.fn().mockResolvedValue({ id }), update: jest.fn() },
      user: { update, findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      $transaction: jest.fn((fn: (client: PrismaService) => Promise<unknown>) => fn(db)),
    } as unknown as PrismaService;
    const avatars = { extractFileId: () => id, present: jest.fn().mockResolvedValue(null) };
    const result = await new UserProfileService(
      db,
      avatars as unknown as AvatarUrlPresenter,
      allowSafety,
    ).update(ownerId, { avatarUrl: id });
    expect(update).toHaveBeenCalledWith({ where: { id: ownerId }, data: { avatarUrl: id } });
    expect(result.avatarUrl).toBeNull();
  });

  it('rejects a file that is not owned or is already rejected', async () => {
    const update = jest.fn();
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      file: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      user: { update, findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      $transaction: jest.fn((fn: (client: PrismaService) => Promise<unknown>) => fn(db)),
    } as unknown as PrismaService;
    const avatars = { extractFileId: () => id };
    await expect(
      new UserProfileService(db, avatars as unknown as AvatarUrlPresenter, allowSafety).update(
        ownerId,
        {
          avatarUrl: id,
        },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
  });

  it('does not save a nickname rejected by content safety', async () => {
    const update = jest.fn();
    const db = { user: { update } } as unknown as PrismaService;
    const avatars = { present: jest.fn() };
    const safety = { assertTextAllowed: jest.fn().mockRejectedValue(new Error('risky')) };
    await expect(
      new UserProfileService(
        db,
        avatars as unknown as AvatarUrlPresenter,
        safety as unknown as ContentSafetyService,
      ).update(ownerId, { nickname: '违规昵称' }),
    ).rejects.toThrow('risky');
    expect(update).not.toHaveBeenCalled();
  });

  it('consumes a matching profile draft in the same transaction as the profile update', async () => {
    const update = jest.fn().mockResolvedValue({
      id: ownerId,
      status: 'ACTIVE',
      nickname: '新昵称',
      avatarUrl: null,
      bio: null,
    });
    const execute = jest.fn().mockResolvedValue(1);
    const tx = { $executeRaw: execute, user: { update } };
    const db = { $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
    const avatars = { present: jest.fn().mockResolvedValue(null) };
    const draftId = '33333333-3333-4333-8333-333333333333';
    const result = await new UserProfileService(
      db as unknown as PrismaService,
      avatars as unknown as AvatarUrlPresenter,
      allowSafety,
    ).update(
      ownerId,
      { nickname: '新昵称' },
      {
        id: draftId,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60000),
      },
    );
    expect(result.nickname).toBe('新昵称');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('refuses to update the profile when the draft was already changed or consumed', async () => {
    const update = jest.fn();
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), user: { update } };
    const db = { $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
    const service = new UserProfileService(
      db as unknown as PrismaService,
      {} as AvatarUrlPresenter,
      allowSafety,
    );
    await expect(
      service.update(
        ownerId,
        { nickname: '新昵称' },
        {
          id: '33333333-3333-4333-8333-333333333333',
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60000),
        },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(update).not.toHaveBeenCalled();
  });

  it('retains the same draft when a retry is rejected by content review', async () => {
    const transaction = jest.fn();
    const safety = {
      assertTextAllowed: jest
        .fn()
        .mockRejectedValue(
          new AppException(
            ErrorCode.CONTENT_REVIEW_REQUIRED,
            '内容暂不能发布',
            HttpStatus.CONFLICT,
          ),
        ),
    };
    const service = new UserProfileService(
      { $transaction: transaction } as unknown as PrismaService,
      {} as AvatarUrlPresenter,
      safety as unknown as ContentSafetyService,
    );
    const draftId = '33333333-3333-4333-8333-333333333333';
    await expect(
      service.update(
        ownerId,
        { nickname: '待修改' },
        {
          id: draftId,
          updatedAt: new Date(),
          expiresAt: new Date(Date.now() + 60000),
        },
      ),
    ).rejects.toMatchObject({ status: 409, response: { details: { draftId, draftSaved: true } } });
    expect(transaction).not.toHaveBeenCalled();
    expect(safety.assertTextAllowed).toHaveBeenCalledWith(ownerId, 1, '待修改', undefined);
  });
});
