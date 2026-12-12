import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsUUID } from 'class-validator';

export class FileIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export enum FileAccessMode {
  PREVIEW = 'PREVIEW',
  DOWNLOAD = 'DOWNLOAD',
}

export class FileAccessDto {
  @ApiProperty({ enum: FileAccessMode }) @IsEnum(FileAccessMode) mode!: FileAccessMode;
}

export class FileMetadataDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid', nullable: true }) activityId!: string | null;
  @ApiProperty() originalName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() category!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ enum: ['PENDING', 'PASSED', 'REJECTED'] }) auditStatus!: string;
  @ApiProperty() uploadedAt!: Date;
  @ApiProperty({ required: false, nullable: true }) videoDurationMs?: number | null;
  @ApiProperty({ required: false, nullable: true }) audioDurationMs?: number | null;
  @ApiProperty({ required: false, nullable: true }) coverStatus?: string | null;
}

export class FileAccessResponseDto {
  @ApiProperty() url!: string;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({ enum: FileAccessMode }) mode!: FileAccessMode;
}
