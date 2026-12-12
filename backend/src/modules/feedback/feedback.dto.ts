import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const FEEDBACK_CATEGORIES = [
  'BUG',
  'ACCOUNT',
  'CHECKIN_UPLOAD',
  'REMINDER_NOTIFY',
  'PRIVACY_SAFETY',
  'OTHER',
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export class FeedbackTicketQueryDto {
  @ApiPropertyOptional({ enum: ['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'] })
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'])
  status?: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize =
    20;
}

export class FeedbackTicketIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class CreateFeedbackTicketDto {
  @ApiProperty({ enum: FEEDBACK_CATEGORIES })
  @IsIn([...FEEDBACK_CATEGORIES])
  category!: FeedbackCategory;
  @ApiProperty() @IsString() @MaxLength(40) subject!: string;
  @ApiProperty() @IsString() @MaxLength(2000) description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) contactPhone?: string;
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  clientContext?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsUUID('4', { each: true })
  attachmentFileIds?: string[];
}

export class CreateFeedbackMessageDto {
  @ApiProperty() @IsString() @MaxLength(2000) body!: string;
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsUUID('4', { each: true })
  attachmentFileIds?: string[];
}

export class ReopenFeedbackTicketDto {
  @ApiProperty() @IsString() @MaxLength(200) reason!: string;
}
