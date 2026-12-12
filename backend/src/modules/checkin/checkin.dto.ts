import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { LocationSource } from '@prisma/client';

export class CheckinLocationDto {
  @ApiProperty() @IsNumber() latitude!: number;
  @ApiProperty() @IsNumber() longitude!: number;
  @ApiProperty({ enum: LocationSource }) @IsEnum(LocationSource) source!: LocationSource;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() accuracyMeters?: number;
  @ApiProperty({ format: 'date-time' }) @IsISO8601() capturedAt!: string;
}

export class CreateCheckinDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() activityId!: string;
  @ApiProperty({ maxLength: 40 }) @IsString() @Matches(/^[\s\S]{1,40}$/u) title?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() bookId?: string;
  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 15 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  fileIds?: string[];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() batchId?: string;
  @ApiPropertyOptional({ type: CheckinLocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CheckinLocationDto)
  location?: CheckinLocationDto;
}

export class CheckinResultDto {
  @ApiProperty() id!: string;
  @ApiProperty() versionId!: string;
  @ApiProperty() targetDate!: string;
  @ApiProperty() submittedAt!: Date;
  @ApiProperty() status!: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) bookId?: string | null;
  @ApiPropertyOptional({ nullable: true }) bookTitle?: string | null;
}

export class CheckinIdDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class EditCheckinDto {
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @Matches(/^[\s\S]{1,40}$/u) title?: string;
  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string | null;
  @ApiPropertyOptional({ type: [String], maxItems: 15 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  fileIds?: string[];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() batchId?: string;
  @ApiPropertyOptional({ type: CheckinLocationDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => CheckinLocationDto)
  location?: CheckinLocationDto | null;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CheckinReasonDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
