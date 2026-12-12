import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { GroupLeaderboardEntryDto, SliceLeaderboardMetric } from '../group/group-leaderboard.dto';

export class GlobalLeaderboardQueryDto {
  @ApiProperty({ enum: SliceLeaderboardMetric })
  @IsEnum(SliceLeaderboardMetric)
  metric!: SliceLeaderboardMetric;

  @ApiProperty({
    description: 'WEEKLY_CHECKIN 仅 YYYY-Www，MONTHLY_CHECKIN 仅 YYYY-MM；其余支持两种周期',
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

export class GlobalParticipationUpdateDto {
  @ApiProperty({ description: '主动开启或关闭全站榜参与' })
  @IsBoolean()
  enabled!: boolean;
}

export class GlobalParticipationDto {
  @ApiProperty() enabled!: boolean;
}

export class GlobalLeaderboardPageDto {
  @ApiProperty({ enum: ['GLOBAL'] }) scope!: 'GLOBAL';
  @ApiProperty({ enum: SliceLeaderboardMetric }) metric!: SliceLeaderboardMetric;
  @ApiProperty() metricVersion!: number;
  @ApiProperty({ enum: ['WEEK', 'MONTH'] }) periodType!: 'WEEK' | 'MONTH';
  @ApiProperty() period!: string;
  @ApiProperty({ type: [GroupLeaderboardEntryDto] }) items!: GroupLeaderboardEntryDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
