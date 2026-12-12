import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsEnum, IsUUID, Max, Min } from 'class-validator';
import { SubmissionStatus } from '@prisma/client';

export class GroupMemberCheckinPathDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  groupId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId!: string;
}

export class GroupCheckinPathDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  groupId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  submissionId!: string;
}

export class GroupMemberCheckinQueryDto {
  @ApiPropertyOptional({ description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  activityId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bookId?: string;

  @ApiPropertyOptional({ enum: SubmissionStatus })
  @IsOptional()
  @IsEnum(SubmissionStatus)
  status?: SubmissionStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 20;
}

export class GroupMemberCheckinItemDto {
  @ApiProperty({ format: 'uuid' }) submissionId!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() activityTitle!: string;
  @ApiPropertyOptional({ nullable: true, format: 'uuid' }) bookId!: string | null;
  @ApiPropertyOptional({ nullable: true }) bookTitle!: string | null;
  @ApiProperty() targetDate!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiProperty() status!: string;
  @ApiProperty({ description: '当前版本可用 AUDIO 文件数；不含文件 ID 或播放能力' })
  recordingCount!: number;
  @ApiProperty({ description: '当前版本可用 AUDIO 时长，毫秒' }) totalAudioDurationMs!: number;
  @ApiProperty() hasText!: boolean;
  @ApiProperty() hasImages!: boolean;
  @ApiPropertyOptional({ nullable: true }) summaryText!: string | null;
  @ApiProperty({ description: '存在当前有效可播放录音时为 true' }) audioAvailable!: boolean;
}

export class GroupMemberCheckinPageDto {
  @ApiProperty({ type: [GroupMemberCheckinItemDto] }) items!: GroupMemberCheckinItemDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiPropertyOptional({ nullable: true }) targetUserId?: string;
  @ApiPropertyOptional({
    description: '录音播放需逐项申请短期地址',
    nullable: true,
  })
  notice?: string | null;
}

export class GroupMemberAudioItemDto {
  @ApiProperty({ format: 'uuid' }) fileId!: string;
  @ApiProperty({ minimum: 0, description: '服务端复核的录音毫秒时长' }) durationMs!: number;
  @ApiProperty({ description: '仍需调用短期 access API 获取播放地址' }) canPlay!: boolean;
}

export class GroupMemberCheckinDetailDto {
  @ApiProperty({ format: 'uuid' }) submissionId!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() activityTitle!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() targetDate!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiProperty() status!: string;
  @ApiProperty() currentVersion!: number;
  @ApiPropertyOptional({ nullable: true }) contentText!: string | null;
  @ApiPropertyOptional({ nullable: true, format: 'uuid' }) bookId!: string | null;
  @ApiPropertyOptional({ nullable: true }) bookTitle!: string | null;
  @ApiProperty() recordingCount!: number;
  @ApiProperty() totalAudioDurationMs!: number;
  @ApiProperty({
    type: [GroupMemberAudioItemDto],
    description: '当前有效版本可播放的录音摘要；无签名 URL',
  })
  audios!: GroupMemberAudioItemDto[];
  @ApiProperty({ type: 'array' }) files!: Array<{
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    category: string;
    status: string;
  }>;
  @ApiPropertyOptional({ nullable: true }) locationName!: string | null;
  @ApiProperty({ description: '存在当前有效可播放录音时为 true' }) audioAvailable!: boolean;
  @ApiPropertyOptional({ nullable: true }) notice?: string | null;
}
