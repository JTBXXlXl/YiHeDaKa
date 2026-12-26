import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { USER_THEME_IDS, UserThemeDto } from './user-theme.dto';

@Injectable()
export class UserThemeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(userId: string): Promise<UserThemeDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE')
      throw new AppException(ErrorCode.SESSION_INVALID, '登录会话无效', HttpStatus.UNAUTHORIZED);
    return { themeId: user.themeId };
  }

  async save(userId: string, themeId: string, requestId: string): Promise<UserThemeDto> {
    if (!USER_THEME_IDS.includes(themeId as (typeof USER_THEME_IDS)[number]))
      throw new AppException(ErrorCode.VALIDATION_FAILED, '主题无效', HttpStatus.BAD_REQUEST);
    return this.prisma.$transaction(async (tx) => {
      // Serialize with account deletion; never accept an arbitrary user ID from the body.
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.status !== 'ACTIVE')
        throw new AppException(ErrorCode.SESSION_INVALID, '登录会话无效', HttpStatus.UNAUTHORIZED);
      if (user.themeId !== themeId) {
        await tx.user.update({ where: { id: userId }, data: { themeId } });
        await this.audit.write(
          {
            actorId: userId,
            action: 'USER_THEME_UPDATED',
            targetType: 'User',
            targetId: userId,
            requestId,
            metadata: { previousThemeId: user.themeId, themeId },
          },
          tx,
        );
      }
      return { themeId };
    });
  }
}
