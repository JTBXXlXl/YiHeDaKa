import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

export enum SliceLeaderboardMetric {
  WEEKLY_CHECKIN = 'WEEKLY_CHECKIN',
  MONTHLY_CHECKIN = 'MONTHLY_CHECKIN',
  BOOK_COUNT = 'BOOK_COUNT',
  RECORDING_COUNT = 'RECORDING_COUNT',
  RECORDING_DURATION = 'RECORDING_DURATION',
}

export class GroupLeaderboardQueryDto {
  @ApiProperty({ enum: SliceLeaderboardMetric })
  @IsEnum(SliceLeaderboardMetric)
  metric!: SliceLeaderboardMetric;

  @ApiProperty({
    description: 'WEEKLY_CHECKIN → YYYY-Www；MONTHLY_CHECKIN → YYYY-MM；书/录音指标支持周或月周期',
    example: '2026-W47',
  })
  @IsString()
  @Matches(/^(\d{4}-W\d{2}|\d{4}-\d{2})$/)
  period!: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;
}

export class GroupLeaderboardEntryDto {
  @ApiProperty() rank!: number;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiPropertyOptional({ nullable: true }) nickname!: string | null;
  @ApiPropertyOptional({ nullable: true }) avatarUrl!: string | null;
  @ApiProperty({
    oneOf: [{ type: 'number' }, { type: 'string' }],
    description: '完成日/数量为数字；录音总时长为十进制毫秒字符串',
  })
  value!: number | string;
  @ApiPropertyOptional({ nullable: true }) secondaryValue?: number | null;
  @ApiProperty({ description: '同分并列' }) tied!: boolean;
}

export class GroupLeaderboardPageDto {
  @ApiProperty({ enum: SliceLeaderboardMetric }) metric!: SliceLeaderboardMetric;
  @ApiProperty({ description: 'metric_version=1，对齐 M5' }) metricVersion!: number;
  @ApiProperty({ enum: ['WEEK', 'MONTH'] }) periodType!: 'WEEK' | 'MONTH';
  @ApiProperty() period!: string;
  @ApiPropertyOptional({ nullable: true }) periodLabel?: string | null;
  @ApiProperty({ type: [GroupLeaderboardEntryDto] }) items!: GroupLeaderboardEntryDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
