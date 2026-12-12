import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MakeupRequestStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CheckinLocationDto } from '../checkin/checkin.dto';
import { ArrayMaxSize, ArrayUnique, IsArray, ValidateNested } from 'class-validator';

export class MakeupActivityIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class MakeupDraftPathDto extends MakeupActivityIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}
export class MakeupRequestIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class MakeupReviewDraftPathDto extends MakeupRequestIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}

export class UpsertMakeupRuleDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty({ minimum: 1, maximum: 365 }) @IsInt() @Min(1) @Max(365) requestWindowDays!: number;
  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 31 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  monthlyQuota?: number | null;
  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  activityQuota?: number | null;
  @ApiProperty() @IsBoolean() requiresApproval!: boolean;
  @ApiProperty() @IsBoolean() restoreStreak!: boolean;
  @ApiProperty() @IsBoolean() countForLeaderboard!: boolean;
}

export class CreateMakeupRequestDto {
  @ApiProperty({ format: 'date' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) targetDate!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ReviewMakeupRequestDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class SubmitMakeupDto {
  @ApiProperty({ maxLength: 40 }) @IsString() @Matches(/^[\s\S]{1,40}$/u) title?: string;
  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 15 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  fileIds?: string[];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() batchId?: string;
  @ApiPropertyOptional({ type: CheckinLocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CheckinLocationDto)
  location?: CheckinLocationDto;
}

export class MakeupPageQueryDto {
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
  @ApiPropertyOptional({ enum: MakeupRequestStatus })
  @IsOptional()
  @IsEnum(MakeupRequestStatus)
  status?: MakeupRequestStatus;
}

export class MakeupRuleResultDto {
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() enabled!: boolean;
  @ApiProperty() requestWindowDays!: number;
  @ApiProperty({ nullable: true }) monthlyQuota!: number | null;
  @ApiProperty({ nullable: true }) activityQuota!: number | null;
  @ApiProperty() requiresApproval!: boolean;
  @ApiProperty() restoreStreak!: boolean;
  @ApiProperty() countForLeaderboard!: boolean;
  @ApiProperty() version!: number;
}

export class MakeupRequestResultDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ format: 'date' }) targetDate!: string;
  @ApiProperty({ enum: MakeupRequestStatus }) status!: MakeupRequestStatus;
  @ApiProperty({ format: 'date-time' }) expiresAt!: Date;
  @ApiProperty({ nullable: true }) reason!: string | null;
  @ApiProperty({ nullable: true }) reviewComment!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true }) reviewedAt!: Date | null;
  @ApiProperty({ format: 'uuid', nullable: true }) submissionId!: string | null;
}

export class MakeupRequestPageDto {
  @ApiProperty({ type: [MakeupRequestResultDto] }) items!: MakeupRequestResultDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}

export class MakeupSubmissionResultDto {
  @ApiProperty({ format: 'uuid' }) requestId!: string;
  @ApiProperty({ format: 'uuid' }) submissionId!: string;
  @ApiProperty({ format: 'uuid' }) versionId!: string;
  @ApiProperty({ format: 'date' }) targetDate!: string;
  @ApiProperty({ format: 'date-time' }) actualSubmittedAt!: Date;
}
