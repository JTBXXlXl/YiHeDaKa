import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class InteractionPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class InteractionItemPathDto extends InteractionPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() itemId!: string;
}

export class InteractionDraftPathDto extends InteractionPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() draftId!: string;
}

export class InteractionContentDto {
  @ApiProperty({ maxLength: 500, description: '正文；有附件时可为空' })
  @IsString()
  @MaxLength(500)
  content!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 9 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(9)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  fileIds?: string[];

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  batchId?: string;
}

export class InteractionDeleteDto {
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() reason?: string;
}

export class InteractionSummaryDto {
  @ApiProperty() likeCount!: number;
  @ApiProperty() commentCount!: number;
  @ApiProperty() likedByMe!: boolean;
}

export class InteractionFileDto {
  @ApiProperty() id!: string;
  @ApiProperty() originalName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() category!: string;
  @ApiProperty() status!: string;
  @ApiPropertyOptional({ nullable: true }) videoDurationMs?: number | null;
  @ApiPropertyOptional({ nullable: true }) audioDurationMs?: number | null;
  @ApiPropertyOptional({ nullable: true }) coverStatus?: string | null;
}

export class InteractionAudioDto {
  @ApiProperty() fileId!: string;
  @ApiProperty() durationMs!: number;
  @ApiProperty() canPlay!: boolean;
}

export class InteractionRecordDto {
  @ApiProperty() id!: string;
  @ApiProperty() authorId!: string;
  @ApiProperty() content!: string;
  @ApiProperty() createdAt!: Date;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) parentId?: string | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) rootId?: string | null;
  @ApiPropertyOptional({ type: [InteractionFileDto] }) files?: InteractionFileDto[];
  @ApiPropertyOptional({ type: InteractionAudioDto, nullable: true })
  audio?: InteractionAudioDto | null;
}

export class InteractionDetailDto extends InteractionSummaryDto {
  @ApiProperty({ type: [InteractionRecordDto] }) comments!: InteractionRecordDto[];
  @ApiProperty({ type: [InteractionRecordDto] }) reviews!: InteractionRecordDto[];
}
