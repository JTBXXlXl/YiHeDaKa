import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export enum ReportTarget {
  CHECKIN_SUBMISSION = 'CHECKIN_SUBMISSION',
  CHECKIN_COMMENT = 'CHECKIN_COMMENT',
  CHECKIN_REVIEW = 'CHECKIN_REVIEW',
}
export enum ReportReason {
  SPAM = 'SPAM',
  ABUSE = 'ABUSE',
  ILLEGAL = 'ILLEGAL',
  OTHER = 'OTHER',
}
export enum ReportAction {
  HIDE = 'HIDE',
  NO_ACTION = 'NO_ACTION',
  DELETE_SOFT = 'DELETE_SOFT',
}
export enum ReportDecision {
  IN_REVIEW = 'IN_REVIEW',
  RESOLVED = 'RESOLVED',
  REJECTED = 'REJECTED',
}

export class CreateContentReportDto {
  @ApiProperty({ enum: ReportTarget }) @IsEnum(ReportTarget) targetType!: ReportTarget;
  @ApiProperty({ format: 'uuid' }) @IsUUID() targetId!: string;
  @ApiProperty({ enum: ReportReason }) @IsEnum(ReportReason) reason!: ReportReason;
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}

export class ReviewContentReportDto {
  @ApiProperty({ enum: ReportDecision }) @IsEnum(ReportDecision) status!: ReportDecision;
  @ApiPropertyOptional({ enum: ReportAction })
  @IsOptional()
  @IsEnum(ReportAction)
  action?: ReportAction;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  resolution?: string;
}

export class ContentReportPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class ContentReportDraftPathDto extends ContentReportPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}
export class EditContentReportDraftDto {
  @ApiProperty({ enum: ReportReason }) @IsEnum(ReportReason) reason!: ReportReason;
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}

export class EditContentReportReviewDraftDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  resolution?: string;
}
