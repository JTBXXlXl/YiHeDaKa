import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export enum SummaryDimension {
  MEMBER = 'MEMBER',
  DATE = 'DATE',
  ACTIVITY = 'ACTIVITY',
}
export enum SummaryScope {
  ACTIVITY = 'ACTIVITY',
  GROUP = 'GROUP',
}
export enum SummaryField {
  NICKNAME = 'NICKNAME',
  PHONE_MASKED = 'PHONE_MASKED',
  COMPLETED_DAYS = 'COMPLETED_DAYS',
  SUBMISSION_COUNT = 'SUBMISSION_COUNT',
  COMPLETION_RATE = 'COMPLETION_RATE',
  MAX_STREAK = 'MAX_STREAK',
  FIRST_SUBMITTED_AT = 'FIRST_SUBMITTED_AT',
  LAST_SUBMITTED_AT = 'LAST_SUBMITTED_AT',
  ATTACHMENT_COUNT = 'ATTACHMENT_COUNT',
}
export enum SummarySort {
  COMPLETED_DESC = 'COMPLETED_DESC',
  COMPLETED_ASC = 'COMPLETED_ASC',
  SUBMISSIONS_DESC = 'SUBMISSIONS_DESC',
  NAME_ASC = 'NAME_ASC',
  DATE_ASC = 'DATE_ASC',
  DATE_DESC = 'DATE_DESC',
}
export class SummaryIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class SummaryRangeDto {
  @ApiProperty({ example: '2026-11-01' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @ApiProperty({ example: '2026-11-30' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
  @ApiPropertyOptional({ enum: SummarySort }) @IsOptional() @IsEnum(SummarySort) sort?: SummarySort;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() memberId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  incompleteOnly?: boolean;
  @ApiPropertyOptional({ description: '仅在额外敏感字段授权通过时生效' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeMaskedPhone?: boolean;
}
export class SummaryTextDto {
  @ApiProperty({ example: '2026-11-16' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 30, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  maxNames = 10;
}
export class SummaryPresetFiltersDto {
  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() memberId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() incompleteOnly?: boolean;
}
export class SaveSummaryPresetDto {
  @ApiProperty({ enum: SummaryScope }) @IsEnum(SummaryScope) scopeType!: SummaryScope;
  @ApiProperty({ format: 'uuid' }) @IsUUID() scopeId!: string;
  @ApiProperty({ minLength: 1, maxLength: 80 }) @IsString() @Length(1, 80) name!: string;
  @ApiProperty({ enum: SummaryDimension }) @IsEnum(SummaryDimension) dimension!: SummaryDimension;
  @ApiProperty({ enum: SummaryField, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(9)
  @IsEnum(SummaryField, { each: true })
  fields!: SummaryField[];
  @ApiPropertyOptional({ type: SummaryPresetFiltersDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SummaryPresetFiltersDto)
  filters?: SummaryPresetFiltersDto;
  @ApiPropertyOptional({ enum: SummarySort }) @IsOptional() @IsEnum(SummarySort) sort?: SummarySort;
}
export class SummaryPresetQueryDto {
  @ApiPropertyOptional({ enum: SummaryScope })
  @IsOptional()
  @IsEnum(SummaryScope)
  scopeType?: SummaryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() scopeId?: string;
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}
export class SummaryPageDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: [Object] }) items!: object[];
}
export class SummaryOverviewDto {
  @ApiProperty() participantCount!: number;
  @ApiProperty() requiredDays!: number;
  @ApiProperty() completedDays!: number;
  @ApiProperty() completionRate!: number;
  @ApiProperty() submissionCount!: number;
  @ApiProperty() attachmentCount!: number;
  @ApiProperty() maxStreak!: number;
}
export class SummaryTextResponseDto {
  @ApiProperty() text!: string;
  @ApiProperty() omittedCount!: number;
  @ApiProperty() incompleteCount!: number;
}
export class SummaryPresetResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: SummaryScope }) scopeType!: SummaryScope;
  @ApiProperty() scopeId!: string;
  @ApiProperty({ enum: SummaryDimension }) dimension!: SummaryDimension;
  @ApiProperty({ enum: SummaryField, isArray: true }) fields!: SummaryField[];
  @ApiProperty() filters!: object;
  @ApiProperty({ enum: SummarySort, nullable: true }) sort!: SummarySort | null;
}
export class SummaryPresetListDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: [SummaryPresetResponseDto] }) items!: SummaryPresetResponseDto[];
}
