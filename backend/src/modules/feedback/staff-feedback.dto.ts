import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class StaffFeedbackQueryDto {
  @ApiPropertyOptional({ enum: ['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'] })
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'])
  status?: string;
  @ApiPropertyOptional({ enum: ['P0', 'P1', 'P2', 'P3'] })
  @IsOptional()
  @IsIn(['P0', 'P1', 'P2', 'P3'])
  priority?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() assigneeId?: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize =
    20;
}

export class StaffFeedbackTicketIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class StaffAssignDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() assigneeId?: string;
}

export class StaffPriorityDto {
  @ApiProperty({ enum: ['P0', 'P1', 'P2', 'P3'] })
  @IsIn(['P0', 'P1', 'P2', 'P3'])
  priority!: 'P0' | 'P1' | 'P2' | 'P3';
}

export class StaffReplyDto {
  @ApiProperty() @IsString() @MaxLength(2000) body!: string;
}

export class StaffNoteDto {
  @ApiProperty() @IsString() @MaxLength(2000) body!: string;
}

export class StaffResolveDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) resolution?: string;
}

export class StaffCloseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) resolution?: string;
}

export class StaffReopenDto {
  @ApiProperty() @IsString() @MaxLength(200) reason!: string;
}
