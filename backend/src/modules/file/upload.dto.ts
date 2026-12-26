import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UploadCategory, UploadStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateUploadSessionDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: '活动附件必传；头像或封面图片可不传，书籍上传已关闭',
  })
  @IsOptional()
  @IsUUID()
  activityId?: string;
  @ApiProperty({ format: 'uuid', description: '一次提交的稳定批次 ID，用于数量与总大小限制' })
  @IsUUID()
  batchId!: string;
  @ApiProperty({ enum: UploadCategory }) @IsEnum(UploadCategory) category!: UploadCategory;
  @ApiProperty({ maxLength: 255 }) @IsString() @MaxLength(255) originalName!: string;
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) mimeType!: string;
  @ApiProperty({ minimum: 1, maximum: 104857600 })
  @IsInt()
  @Min(1)
  @Max(104857600)
  sizeBytes!: number;
}

export class UploadSessionIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class VideoPartParamsDto extends UploadSessionIdDto {
  @ApiProperty({ minimum: 1, maximum: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  partNumber!: number;
}

export class UploadCredentialsDto {
  @ApiProperty() tmpSecretId!: string;
  @ApiProperty() tmpSecretKey!: string;
  @ApiProperty() sessionToken!: string;
}

export class UploadGrantDto {
  @ApiProperty({ enum: ['local', 'cos', 'oss'] }) mode!: 'local' | 'cos' | 'oss';
  @ApiProperty() bucket!: string;
  @ApiProperty() region!: string;
  @ApiProperty() objectKey!: string;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({ required: false, type: () => UploadCredentialsDto })
  credentials?: UploadCredentialsDto;
  @ApiProperty({ required: false }) uploadUrl?: string;
  @ApiProperty({ required: false }) multipart?: boolean;
  @ApiProperty({ required: false }) partSizeBytes?: number;
  @ApiProperty({ required: false }) partCount?: number;
}

export class UploadSessionResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: UploadStatus }) status!: UploadStatus;
  @ApiProperty() objectKey!: string;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({ required: false, format: 'uuid', description: '会话完成确认后对应的文件 ID' })
  fileId?: string;
  @ApiProperty({ required: false, type: UploadGrantDto }) grant?: UploadGrantDto;
}
