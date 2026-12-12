import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { GroupIdDto } from './group.dto';

export class GroupMemberPathDto extends GroupIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
}

export class GroupDisableDraftPathDto extends GroupMemberPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}

export class GroupReasonDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DisableGroupMemberDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  until?: string;
}

export class ConfirmGroupActionDto {
  @ApiProperty({ enum: [true], description: '用户已完成二次确认' })
  @IsBoolean()
  @Equals(true)
  confirm!: boolean;
}

export class TransferGroupOwnerDto extends ConfirmGroupActionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() targetUserId!: string;
}

export class GroupManagementResultDto {
  @ApiProperty() groupId!: string;
  @ApiPropertyOptional() targetUserId?: string;
  @ApiPropertyOptional() role?: string;
  @ApiPropertyOptional() memberStatus?: string;
  @ApiPropertyOptional() groupStatus?: string;
  @ApiPropertyOptional() ownerId?: string;
  @ApiPropertyOptional({ format: 'date-time' }) disabledUntil?: Date | null;
}

export class GroupManagementLogDto {
  @ApiProperty() id!: string;
  @ApiPropertyOptional() actorId?: string | null;
  @ApiPropertyOptional() targetUserId?: string | null;
  @ApiProperty() action!: string;
  @ApiPropertyOptional() reason?: string | null;
  @ApiPropertyOptional() beforeState?: unknown;
  @ApiPropertyOptional() afterState?: unknown;
  @ApiProperty() requestId!: string;
  @ApiProperty() createdAt!: Date;
}

export class GroupManagementLogsPageDto {
  @ApiProperty({ type: [GroupManagementLogDto] }) items!: GroupManagementLogDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
