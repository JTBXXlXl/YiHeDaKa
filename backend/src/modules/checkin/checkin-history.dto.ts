import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

export enum HistoryScope {
  OWN = 'OWN',
  VISIBLE = 'VISIBLE',
}

export class HistoryPageQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() activityId?: string;
  @ApiPropertyOptional({ enum: HistoryScope, default: HistoryScope.OWN })
  @IsOptional()
  @IsEnum(HistoryScope)
  scope: HistoryScope = HistoryScope.OWN;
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

export class HistoryDaysQueryDto extends HistoryPageQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

export class HistoryDayParamsDto {
  @ApiProperty({ example: '2026-11-16' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
}

export class HistoryIdParamsDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class HistoryVersionParamsDto extends HistoryIdParamsDto {
  @ApiProperty({ minimum: 1 })
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  versionNo!: number;
}

export class HistoryVersionPageQueryDto {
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

export class HistoryDayDto {
  @ApiProperty({ example: '2026-11-16' }) date!: string;
  @ApiProperty() recordCount!: number;
  @ApiProperty({ format: 'date-time', nullable: true }) latestSubmittedAt!: Date | null;
}

export class HistoryDaysResponseDto {
  @ApiProperty({ type: [HistoryDayDto] }) items!: HistoryDayDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() hasMore!: boolean;
}

export class HistoryRecordDto {
  @ApiProperty() title!: string;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() activityTitle!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: '2026-11-16' }) targetDate!: string;
  @ApiProperty({ format: 'date-time' }) submittedAt!: Date;
  @ApiProperty() status!: string;
  @ApiProperty() currentVersion!: number;
  @ApiProperty() summaryText!: string;
  @ApiProperty() fileCount!: number;
  @ApiProperty({ nullable: true }) thumbnailFileId!: string | null;
  @ApiProperty({ nullable: true }) locationName!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true }) bookId!: string | null;
  @ApiProperty({ nullable: true }) bookTitle!: string | null;
  @ApiProperty({ type: () => HistoryAudioDto, nullable: true }) audio!: HistoryAudioDto | null;
}

export class HistoryAudioDto {
  @ApiProperty({ format: 'uuid' }) fileId!: string;
  @ApiProperty({ minimum: 0 }) durationMs!: number;
  @ApiProperty({ description: '仅表示可申请播放，实际访问仍由文件接口重新鉴权' })
  canPlay!: boolean;
}

export class HistoryRecordsResponseDto {
  @ApiProperty({ type: [HistoryRecordDto] }) items!: HistoryRecordDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}

export class HistoryFileDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() originalName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() category!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ nullable: true }) videoDurationMs!: number | null;
  @ApiProperty({ nullable: true }) coverStatus!: string | null;
}

export class HistoryLocationDto {
  @ApiProperty({ nullable: true }) name!: string | null;
  @ApiProperty() source!: string;
  @ApiProperty({ format: 'date-time' }) capturedAt!: string;
  @ApiPropertyOptional({ description: '仅本人或活动发起人返回' }) address?: string | null;
  @ApiPropertyOptional({ description: '仅本人或活动发起人返回' }) latitude?: number;
  @ApiPropertyOptional({ description: '仅本人或活动发起人返回' }) longitude?: number;
  @ApiPropertyOptional({ description: '仅本人或活动发起人返回' }) accuracyMeters?: number | null;
}

export class HistoryVersionDto {
  @ApiProperty({ nullable: true }) title!: string | null;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() versionNo!: number;
  @ApiProperty() changeType!: string;
  @ApiProperty({ nullable: true }) changeReason!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ nullable: true }) contentText!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true }) bookId!: string | null;
  @ApiProperty({ nullable: true }) bookTitle!: string | null;
  @ApiProperty({ type: HistoryAudioDto, nullable: true }) audio!: HistoryAudioDto | null;
  @ApiProperty({ type: [HistoryFileDto] }) files!: HistoryFileDto[];
  @ApiProperty({ type: HistoryLocationDto, nullable: true }) location!: HistoryLocationDto | null;
}

export class HistoryDetailDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() activityTitle!: string;
  @ApiProperty() personalReading!: boolean;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() targetDate!: string;
  @ApiProperty({ format: 'date-time' }) submittedAt!: Date;
  @ApiProperty() status!: string;
  @ApiProperty() currentVersion!: number;
  @ApiProperty({ format: 'date-time', nullable: true }) deletedAt!: Date | null;
  @ApiProperty({ nullable: true }) deleteReason!: string | null;
  @ApiProperty({ type: HistoryVersionDto }) version!: HistoryVersionDto;
}

export class HistoryVersionsResponseDto {
  @ApiProperty({ type: [HistoryVersionDto] }) items!: HistoryVersionDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
