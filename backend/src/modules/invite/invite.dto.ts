import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InviteTargetType } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateInviteDto {
  @ApiProperty({ enum: InviteTargetType }) @IsEnum(InviteTargetType) targetType!: InviteTargetType;
  @ApiProperty({ format: 'uuid' }) @IsUUID() targetId!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() targetUserId?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  expiresAt?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  maxUses?: number;
}

export class InviteCodeDto {
  @ApiProperty({ description: '邀请码，仅在请求体传输' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  code!: string;
  @ApiPropertyOptional({ format: 'uuid', description: '分享载体返回的渠道 ID；省略则归入未归因' })
  @IsOptional()
  @IsUUID()
  channelId?: string;
}

export class InviteCarrierRequestDto extends InviteCodeDto {
  @ApiPropertyOptional({ description: '投放渠道，1-32 位字母、数字、下划线或连字符；默认 default' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,32}$/)
  channelCode?: string;
}

export class InviteSceneDto {
  @ApiProperty({ description: '小程序码场景别名' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{22}$/)
  scene!: string;
}

export class InviteIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class InviteClaimPathDto extends InviteIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() claimId!: string;
}

export class InviteDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: InviteTargetType }) targetType!: InviteTargetType;
  @ApiProperty() targetId!: string;
  @ApiProperty() status!: string;
  @ApiPropertyOptional() code?: string;
  @ApiPropertyOptional() expiresAt?: Date;
  @ApiPropertyOptional() maxUses?: number | null;
  @ApiPropertyOptional() usedCount?: number;
}
