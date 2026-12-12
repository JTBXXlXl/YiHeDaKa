import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class HelpArticleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) categoryCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) q?: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize =
    20;
}
export class HelpManageQueryDto extends HelpArticleQueryDto {
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: string;
}
export class HelpIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class CreateHelpArticleDto {
  @ApiProperty() @IsString() @MaxLength(40) code!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty() @IsString() @MaxLength(80) title!: string;
  @ApiProperty() @IsString() content!: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  keywords?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() displayOrder?: number;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: string;
}
export class UpdateHelpArticleDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() content?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  keywords?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() displayOrder?: number;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: string;
}
export class UpdateHelpCategoryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) name?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() displayOrder?: number;
  @ApiPropertyOptional({ enum: ['PUBLISHED', 'HIDDEN'] })
  @IsOptional()
  @IsIn(['PUBLISHED', 'HIDDEN'])
  status?: string;
}
export class GuideStatusDto {
  @ApiProperty({ enum: ['COMPLETED', 'DISMISSED'] })
  @IsIn(['COMPLETED', 'DISMISSED'])
  guideStatus!: 'COMPLETED' | 'DISMISSED';
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) guideVersion!: number;
}
