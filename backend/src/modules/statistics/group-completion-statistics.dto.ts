import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

export enum GroupCompletionStatsScope {
  GROUP = 'GROUP',
  TASK = 'TASK',
  PLAN = 'PLAN',
}

export enum GroupCompletionStatsPeriod {
  DAY = 'DAY',
  WEEK = 'WEEK',
  MONTH = 'MONTH',
  CUSTOM = 'CUSTOM',
}

export class GroupCompletionStatsQueryDto {
  @ApiProperty({ enum: GroupCompletionStatsScope })
  @IsEnum(GroupCompletionStatsScope)
  scopeType!: GroupCompletionStatsScope;
  @ApiPropertyOptional({ format: 'uuid', description: 'TASK/PLAN 必填，GROUP 不传' })
  @IsOptional()
  @IsUUID()
  scopeId?: string;
  @ApiProperty({ enum: GroupCompletionStatsPeriod })
  @IsEnum(GroupCompletionStatsPeriod)
  periodType!: GroupCompletionStatsPeriod;
  @ApiProperty({ example: '2026-11-01' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @ApiProperty({ example: '2026-11-30' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() memberId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;
  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;
}

export class GroupCompletionStatsBucketDto {
  @ApiProperty({ format: 'date' }) from!: string;
  @ApiProperty({ format: 'date' }) to!: string;
  @ApiProperty() memberCount!: number;
  @ApiProperty({ nullable: true }) requiredMemberDays!: number | null;
  @ApiProperty({ nullable: true }) completedMemberDays!: number | null;
  @ApiProperty({ nullable: true }) completionRate!: number | null;
  @ApiProperty() validSubmissionCount!: number;
  @ApiProperty() eligibleSubmissionCount!: number;
}

export class GroupCompletionStatsPageDto {
  @ApiProperty({ enum: GroupCompletionStatsScope }) scopeType!: GroupCompletionStatsScope;
  @ApiProperty({ format: 'uuid' }) scopeId!: string;
  @ApiProperty({ enum: GroupCompletionStatsPeriod }) periodType!: GroupCompletionStatsPeriod;
  @ApiProperty() memberCount!: number;
  @ApiProperty() completionConfigured!: boolean;
  @ApiProperty({ type: GroupCompletionStatsBucketDto }) totals!: GroupCompletionStatsBucketDto;
  @ApiProperty({ type: [GroupCompletionStatsBucketDto] }) items!: GroupCompletionStatsBucketDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
