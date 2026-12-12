import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

export enum CalendarDayStatus {
  NO_REQUIREMENT = 'NO_REQUIREMENT',
  INCOMPLETE = 'INCOMPLETE',
  COMPLETED = 'COMPLETED',
}

export class MonthQueryDto {
  @ApiProperty({ minimum: 1900, maximum: 2100 })
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1900)
  @Max(2100)
  year!: number;
  @ApiProperty({ minimum: 1, maximum: 12 })
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() activityId?: string;
}
export class YearQueryDto {
  @ApiProperty({ minimum: 1900, maximum: 2100 })
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1900)
  @Max(2100)
  year!: number;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() activityId?: string;
}
export class YearsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() activityId?: string;
}
export class ActivityProgressParamsDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
  @ApiProperty({ example: '2026-11-16' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
}
export class ProgressPageDto {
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
export class CalendarDayDto {
  @ApiProperty() date!: string;
  @ApiProperty({ enum: CalendarDayStatus }) status!: CalendarDayStatus;
  @ApiProperty() submissionCount!: number;
}
export class MonthSummaryDto {
  @ApiProperty() requiredDays!: number;
  @ApiProperty() completedDays!: number;
  @ApiProperty() completionRate!: number;
  @ApiProperty() submissionCount!: number;
  @ApiProperty() maxStreak!: number;
}
export class MonthResponseDto {
  @ApiProperty() year!: number;
  @ApiProperty() month!: number;
  @ApiProperty({ type: [CalendarDayDto] }) days!: CalendarDayDto[];
  @ApiProperty({ type: MonthSummaryDto }) summary!: MonthSummaryDto;
}
export class YearMonthDto extends MonthSummaryDto {
  @ApiProperty() month!: number;
}
export class YearResponseDto {
  @ApiProperty() year!: number;
  @ApiProperty({ type: [YearMonthDto] }) months!: YearMonthDto[];
  @ApiProperty({ type: MonthSummaryDto }) summary!: MonthSummaryDto;
  @ApiProperty() activeMonths!: number;
}
export class YearsResponseDto {
  @ApiProperty({ type: [Number] }) years!: number[];
}
export class ProgressMemberDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ nullable: true }) nickname!: string | null;
  @ApiProperty({ enum: CalendarDayStatus }) status!: CalendarDayStatus;
  @ApiProperty() submissionCount!: number;
}
export class ProgressResponseDto {
  @ApiProperty({ example: '2026-11-16' }) date!: string;
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: [ProgressMemberDto] }) items!: ProgressMemberDto[];
}
