import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  ActivityFrequencyType,
  ActivityJoinPolicy,
  ActivityStatus,
  ActivityType,
  ActivityVisibility,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class ActivityContentPartDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5000) maxLength?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(9) maxCount?: number;
}

export class ActivityAudioContentPartDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 5, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxCount?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 600000, default: 3000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600000)
  minDurationMs?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 600000, default: 600000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600000)
  maxDurationMs?: number;
}

export class ActivityContentRuleDto {
  @ApiPropertyOptional({ type: ActivityContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentPartDto)
  text?: ActivityContentPartDto;
  @ApiPropertyOptional({ type: ActivityContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentPartDto)
  image?: ActivityContentPartDto;
  @ApiPropertyOptional({ type: ActivityContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentPartDto)
  file?: ActivityContentPartDto;
  @ApiPropertyOptional({ type: ActivityContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentPartDto)
  video?: ActivityContentPartDto;
  @ApiPropertyOptional({ type: ActivityContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentPartDto)
  location?: ActivityContentPartDto;
  @ApiPropertyOptional({ type: ActivityAudioContentPartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityAudioContentPartDto)
  audio?: ActivityAudioContentPartDto;
  @ApiPropertyOptional({ minimum: 0, maximum: 6 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  minimumContentTypes?: number;
}

export class ActivityRuleInputDto {
  @ApiPropertyOptional({ enum: ActivityFrequencyType, default: ActivityFrequencyType.DAILY })
  @IsOptional()
  @IsEnum(ActivityFrequencyType)
  frequencyType?: ActivityFrequencyType;
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays?: number[];
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(366)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { each: true })
  customDates?: string[];
  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  dailyStartTime?: string;
  @ApiPropertyOptional({ example: '22:00' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  dailyEndTime?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  dailySubmissionLimit?: number;
  @ApiPropertyOptional({ type: ActivityContentRuleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityContentRuleDto)
  contentRule?: ActivityContentRuleDto;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowViewOthers?: boolean;
}

export class CreateActivityDto {
  @ApiProperty({ enum: ActivityType }) @IsEnum(ActivityType) type!: ActivityType;
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Matches(/\S/u)
  title!: string;
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() coverFileId?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 11 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(11)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  overviewMediaFileIds?: string[];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() planId?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() requiredInPlan?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 366, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(366)
  targetCheckinDays?: number | null;
  @ApiPropertyOptional({
    description: 'IANA 时区；省略时服务端默认 Asia/Shanghai',
    example: 'Asia/Shanghai',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/)
  timezone?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  startAt?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  endAt?: string;
  @ApiPropertyOptional({ enum: ActivityVisibility })
  @IsOptional()
  @IsEnum(ActivityVisibility)
  visibility?: ActivityVisibility;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() openToMembers?: boolean;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() interactionEnabled?: boolean;
  @ApiPropertyOptional({ enum: ActivityJoinPolicy })
  @IsOptional()
  @IsEnum(ActivityJoinPolicy)
  joinPolicy?: ActivityJoinPolicy;
  @ApiPropertyOptional({ type: ActivityRuleInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityRuleInputDto)
  rules?: ActivityRuleInputDto;
}

export class UpdateActivityDto extends PartialType(
  OmitType(CreateActivityDto, ['type', 'groupId', 'planId', 'requiredInPlan'] as const),
) {}

export class ActivityIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class ActivityListQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: '仅查询指定圈子的任务' })
  @IsOptional()
  @IsUUID()
  groupId?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
  @ApiPropertyOptional({ enum: ActivityStatus })
  @IsOptional()
  @IsEnum(ActivityStatus)
  status?: ActivityStatus;
}

export class ActivityCapabilitiesDto {
  @ApiProperty() canManage!: boolean;
  @ApiProperty() canSubmit!: boolean;
  @ApiProperty() canInvite!: boolean;
  @ApiProperty() canViewProgress!: boolean;
  /** 补卡规则/待审/审批：群组=圈主 OWNER；个人=活动创建者 */
  @ApiProperty() canManageMakeup!: boolean;
}

export class ActivityDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ActivityType }) type!: ActivityType;
  @ApiProperty() title!: string;
  @ApiPropertyOptional() description?: string | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) coverFileId?: string | null;
  @ApiProperty({ type: [String] }) overviewMediaFileIds?: string[];
  @ApiPropertyOptional() checkinUserCount?: number;
  @ApiPropertyOptional() groupId?: string | null;
  @ApiProperty() openToMembers!: boolean;
  @ApiProperty() interactionEnabled!: boolean;
  @ApiPropertyOptional() planId?: string | null;
  @ApiPropertyOptional() requiredInPlan?: boolean | null;
  @ApiPropertyOptional({ nullable: true }) targetCheckinDays?: number | null;
  @ApiPropertyOptional() targetCheckinCompletedDays?: number;
  @ApiPropertyOptional() ruleVersion?: number;
  @ApiPropertyOptional() ruleEffectiveAt?: Date;
  @ApiPropertyOptional() ownerId?: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) sourceTemplateId?: string | null;
  @ApiPropertyOptional({ nullable: true }) sourceTemplateVersion?: number | null;
  @ApiPropertyOptional() timezone?: string;
  @ApiPropertyOptional() startAt?: Date;
  @ApiPropertyOptional() endAt?: Date | null;
  @ApiPropertyOptional({ enum: ActivityJoinPolicy }) joinPolicy?: ActivityJoinPolicy;
  @ApiPropertyOptional({ enum: ActivityVisibility }) visibility?: ActivityVisibility;
  @ApiProperty({ enum: ActivityStatus }) status!: ActivityStatus;
  @ApiPropertyOptional() rules?: unknown;
  @ApiProperty({ type: ActivityCapabilitiesDto }) capabilities!: ActivityCapabilitiesDto;
}

export class ActivityListPageDto {
  @ApiProperty({ type: [ActivityDto] }) items!: ActivityDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
