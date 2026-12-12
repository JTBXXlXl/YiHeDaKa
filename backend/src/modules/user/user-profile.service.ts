import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import type { UpdateUserProfileDto, UserProfileDto } from './user.dto';

@Injectable()
export class UserProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly avatars: AvatarUrlPresenter,
    private readonly safety: ContentSafetyService,
  ) {}

  async get(userId: string): Promise<UserProfileDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new AppException(ErrorCode.SESSION_INVALID, '登录会话无效', HttpStatus.UNAUTHORIZED);
    }
    return this.toDto(user);
  }

  async update(
    userId: string,
    input: UpdateUserProfileDto,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ): Promise<UserProfileDto> {
    const data: {
      nickname?: string | null;
      avatarUrl?: string | null;
      bio?: string | null;
    } = {};

    if (input.nickname !== undefined) {
      const nickname = input.nickname.trim();
      if (!nickname) {
        throw new AppException(ErrorCode.VALIDATION_FAILED, '请填写用户名', HttpStatus.BAD_REQUEST);
      }
      if ([...nickname].length > 80) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          '用户名不能超过 80 个字',
          HttpStatus.BAD_REQUEST,
        );
      }
      data.nickname = nickname;
    }

    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl === null) {
        data.avatarUrl = null;
      } else {
        const avatarUrl = input.avatarUrl.trim();
        if (!avatarUrl) {
          data.avatarUrl = null;
        } else if (avatarUrl.length > 512) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            '头像地址过长',
            HttpStatus.BAD_REQUEST,
          );
        } else {
          // 持久化 fileId，避免把 60s 本地签名 URL 写入用户表
          const fileId = this.avatars.extractFileId(avatarUrl);
          if (!fileId) {
            throw new AppException(
              ErrorCode.VALIDATION_FAILED,
              '头像无效，请重新上传',
              HttpStatus.BAD_REQUEST,
            );
          }
          const file = await this.prisma.file.findFirst({
            where: {
              id: fileId,
              ownerId: userId,
              deletedAt: null,
              category: 'IMAGE',
              auditStatus: { not: 'REJECTED' },
              status: { in: ['UPLOADED', 'BOUND'] },
            },
            select: { id: true },
          });
          if (!file) {
            throw new AppException(
              ErrorCode.VALIDATION_FAILED,
              '头像文件不存在或不可用',
              HttpStatus.BAD_REQUEST,
            );
          }
          data.avatarUrl = file.id;
        }
      }
    }

    if (input.bio !== undefined) {
      if (input.bio === null) {
        data.bio = null;
      } else {
        const bio = input.bio.trim();
        if ([...bio].length > 200) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            '个人描述不能超过 200 个字',
            HttpStatus.BAD_REQUEST,
          );
        }
        data.bio = bio || null;
      }
    }

    if (Object.keys(data).length === 0) {
      return this.get(userId);
    }

    const draft = retryDraft
      ? undefined
      : { kind: 'PROFILE_EDIT' as const, targetId: userId, snapshot: data };
    try {
      if (data.nickname) await this.safety.assertTextAllowed(userId, 1, data.nickname, draft);
      if (data.bio) await this.safety.assertTextAllowed(userId, 1, data.bio, draft);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const stillAvailable = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: stillAvailable ? retryDraft.id : null,
        draftSaved: stillAvailable,
      });
    }

    // 绑定待审头像不等于审核通过；Presenter 只展示 PASSED 文件。
    const user = retryDraft
      ? await this.prisma.$transaction(async (tx) => {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts
            WHERE id=${retryDraft.id}::uuid AND user_id=${userId}::uuid
              AND kind='PROFILE_EDIT' AND target_id=${userId}::uuid
              AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1)
            throw new AppException(
              ErrorCode.CONFLICT,
              '修改稿已变化或过期，请刷新后重试',
              HttpStatus.CONFLICT,
            );
          return tx.user.update({ where: { id: userId }, data });
        })
      : await this.prisma.user.update({ where: { id: userId }, data });
    return this.toDto(user);
  }

  private async toDto(user: {
    id: string;
    status: string;
    nickname: string | null;
    avatarUrl: string | null;
    bio?: string | null;
  }): Promise<UserProfileDto> {
    return {
      id: user.id,
      status: user.status,
      nickname: user.nickname,
      avatarUrl: await this.avatars.present(user.avatarUrl),
      bio: user.bio ?? null,
    };
  }
}
