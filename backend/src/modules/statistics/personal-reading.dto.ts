import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class PersonalReadingQueryDto {
  @ApiProperty({ description: 'ISO 周 YYYY-Www 或自然月 YYYY-MM', example: '2026-W47' })
  @IsString()
  @Matches(/^(\d{4}-W\d{2}|\d{4}-\d{2})$/)
  period!: string;
}

export class PersonalReadingStatDto {
  @ApiProperty({ enum: ['WEEK', 'MONTH'] }) periodType!: 'WEEK' | 'MONTH';
  @ApiProperty() period!: string;
  @ApiProperty() metricVersion!: number;
  @ApiProperty() completedDays!: number;
  @ApiProperty() leaderboardCompletedDays!: number;
  @ApiProperty() bookCount!: number;
  @ApiProperty() recordingCount!: number;
  @ApiProperty({ description: '十进制毫秒字符串，避免 BIGINT 精度丢失' })
  recordingDurationMs!: string;
}
