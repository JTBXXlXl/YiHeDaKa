import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

export class WechatLoginDto {
  @ApiProperty({ description: 'wx.login 返回的一次性 code', example: 'wx_login_code' })
  @IsString()
  @Length(1, 256)
  @Matches(/^[\x21-\x7e]+$/)
  code!: string;
}

export class RefreshTokenDto {
  @ApiProperty({ description: '上一次登录或刷新返回的 refreshToken' })
  @IsString()
  @Length(40, 128)
  refreshToken!: string;
}

export class AuthUserDto {
  @ApiProperty({ description: '用户保存的主题 ID', default: 'lavender' })
  themeId?: string;

  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['ACTIVE', 'DISABLED', 'DELETED'] })
  status!: string;

  @ApiProperty({ required: false, nullable: true })
  nickname?: string | null;

  @ApiProperty({ required: false, nullable: true })
  avatarUrl?: string | null;

  @ApiProperty({ required: false, nullable: true })
  bio?: string | null;
}

export class AuthTokensDto {
  @ApiProperty({ description: 'Bearer token' })
  accessToken!: string;

  @ApiProperty()
  refreshToken!: string;

  @ApiProperty({ format: 'date-time' })
  accessExpiresAt!: string;

  @ApiProperty({ format: 'date-time' })
  refreshExpiresAt!: string;

  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;
}
