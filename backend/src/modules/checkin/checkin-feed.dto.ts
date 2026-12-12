import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class CheckinFeedPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() activityId!: string;
}

export class GroupCheckinFeedPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() groupId!: string;
}

export class CheckinFeedQueryDto {
  @ApiPropertyOptional({ default: 1 }) @Transform(({ value }) => Number(value))
  @IsInt() @Min(1) @Max(10000) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 }) @Transform(({ value }) => Number(value))
  @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class CheckinFeedItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() userId!: string;
  @ApiProperty({ nullable: true }) nickname!: string | null;
  @ApiProperty({ nullable: true }) avatarUrl!: string | null;
  @ApiProperty() title!: string;
  @ApiProperty() summaryText!: string;
  @ApiProperty({ type: [String] }) mediaTypes!: string[];
  @ApiProperty() targetDate!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiProperty() relativeTime!: string;
  @ApiProperty() likeCount!: number;
  @ApiProperty() commentCount!: number;
  @ApiProperty() reviewCount!: number;
  @ApiPropertyOptional() activityId?: string;
  @ApiPropertyOptional() activityTitle?: string;
}

export class CheckinFeedResponseDto {
  @ApiProperty({ type: [CheckinFeedItemDto] }) items!: CheckinFeedItemDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() businessDate!: string;
}
