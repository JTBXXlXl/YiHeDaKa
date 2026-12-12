import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

export enum CompletionLeaderboardScope {
  TASK = 'TASK',
  PLAN = 'PLAN',
  GROUP = 'GROUP',
}
export enum CompletionLeaderboardMetric {
  VALID_SUBMISSION_COUNT = 'VALID_SUBMISSION_COUNT',
  COMPLETED_DAYS = 'COMPLETED_DAYS',
  CURRENT_STREAK = 'CURRENT_STREAK',
}
export enum CompletionLeaderboardPeriod {
  DAY = 'DAY',
  WEEK = 'WEEK',
  MONTH = 'MONTH',
  ALL = 'ALL',
}

export class CompletionLeaderboardQueryDto {
  @ApiProperty({ enum: CompletionLeaderboardScope })
  @IsEnum(CompletionLeaderboardScope)
  scopeType!: CompletionLeaderboardScope;
  @ApiPropertyOptional({ format: 'uuid', description: 'TASK/PLAN 必填；GROUP 使用当前圈 ID' })
  @IsOptional()
  @IsUUID()
  scopeId?: string;
  @ApiProperty({ enum: CompletionLeaderboardMetric })
  @IsEnum(CompletionLeaderboardMetric)
  metric!: CompletionLeaderboardMetric;
  @ApiProperty({ enum: CompletionLeaderboardPeriod })
  @IsEnum(CompletionLeaderboardPeriod)
  periodType!: CompletionLeaderboardPeriod;
  @ApiPropertyOptional({
    description: 'DAY: YYYY-MM-DD；WEEK: YYYY-Www；MONTH: YYYY-MM；ALL: 不传',
  })
  @IsOptional()
  @IsString()
  @Matches(/^(\d{4}-\d{2}-\d{2}|\d{4}-W\d{2}|\d{4}-\d{2})$/)
  period?: string;
  @ApiPropertyOptional({ minimum: 1, description: '仅查询指定规则版本的日事实' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ruleVersion?: number;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class CompletionLeaderboardEntryDto {
  @ApiProperty() rank!: number;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiPropertyOptional({ nullable: true }) nickname!: string | null;
  @ApiPropertyOptional({ nullable: true }) avatarUrl!: string | null;
  @ApiProperty() value!: number;
  @ApiPropertyOptional({ nullable: true, format: 'date-time' }) achievedAt!: string | null;
  @ApiProperty() tied!: boolean;
}

export class CompletionLeaderboardPageDto {
  @ApiProperty({ enum: [2] }) metricVersion!: 2;
  @ApiProperty({ enum: CompletionLeaderboardScope }) scopeType!: CompletionLeaderboardScope;
  @ApiProperty({ format: 'uuid' }) scopeId!: string;
  @ApiProperty({ enum: CompletionLeaderboardMetric }) metric!: CompletionLeaderboardMetric;
  @ApiProperty({ enum: CompletionLeaderboardPeriod }) periodType!: CompletionLeaderboardPeriod;
  @ApiPropertyOptional({ nullable: true }) period!: string | null;
  @ApiPropertyOptional({ nullable: true }) requestedRuleVersion!: number | null;
  @ApiProperty({ type: [Number] }) ruleVersions!: number[];
  @ApiProperty({ type: [CompletionLeaderboardEntryDto] }) items!: CompletionLeaderboardEntryDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
