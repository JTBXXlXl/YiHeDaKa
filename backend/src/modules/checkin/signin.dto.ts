import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class SigninActivityIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class SigninDraftPathDto extends SigninActivityIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}

export class SigninSessionIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class CreateSigninSessionDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title!: string;
  @ApiProperty({ format: 'date-time' }) @IsDateString() startsAt!: string;
  @ApiProperty({ format: 'date-time' }) @IsDateString() endsAt!: string;
}

export class SigninSessionResultDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ enum: ['OPEN', 'CLOSED'] }) status!: string;
}

export class SigninResultDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) sessionId!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ format: 'date' }) targetDate!: string;
  @ApiProperty({ format: 'date-time' }) signedAt!: Date;
  @ApiProperty({ enum: ['ONE_TAP', 'QR'] }) source!: string;
}

export class ScanSigninDto {
  @ApiPropertyOptional({ minLength: 20, maxLength: 900, description: '短期签名签到令牌' })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(900)
  token?: string;

  @ApiPropertyOptional({
    minLength: 22,
    maxLength: 22,
    description: '微信小程序码 scene；与 token 二选一',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{22}$/)
  scene?: string;
}

export class SigninQrTokenDto {
  @ApiProperty({ description: '短期签名令牌，不应写入普通日志' }) token!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: Date;
  @ApiProperty({ minimum: 30, maximum: 60 }) rotationSeconds!: number;
  @ApiProperty({ description: '小程序码 scene，22 字符' }) scene!: string;
  @ApiProperty({
    description: 'Canvas/小程序内扫码载荷 easyhe.signin.v1:<token>；系统相机扫 canvas 仍会显示文本',
  })
  qrContent!: string;
  @ApiPropertyOptional({ description: '微信小程序码短期素材路径；生成失败时省略' })
  miniCodeAssetPath?: string;
  @ApiPropertyOptional({ format: 'date-time' }) miniCodeAssetExpiresAt?: Date;
}

export class SigninQrAssetPathDto {
  @ApiProperty({ minLength: 16, maxLength: 64 })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{16,64}$/)
  assetId!: string;
}

export class ClosedSigninSessionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['CLOSED'] }) status!: string;
  @ApiProperty({ format: 'date-time' }) closedAt!: Date;
}
