import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class BookIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class BookBindingPathDto extends BookIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() bookId!: string;
}

export class BookRefDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() bookId!: string;
}

export class CreateBookDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @IsString()
  @MaxLength(100)
  title!: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  author?: string;
  @ApiPropertyOptional({ description: '10 或 13 位 ISBN，可含连字符' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[0-9-]+$/)
  isbn?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  coverFileId?: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'PDF、TXT、DOC、DOCX 或图片文件 ID；与 contentText 二选一',
  })
  @IsOptional()
  @IsUUID()
  contentFileId?: string;
  @ApiPropertyOptional({
    maxLength: 100000,
    description: '直接输入的书本正文；与 contentFileId 二选一',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100000)
  contentText?: string;
}

export class BookPageDto {
  @ApiPropertyOptional({ default: 1 })
  @Transform(({ value }: { value: unknown }) => Number(value ?? 1))
  @IsInt()
  @Min(1)
  page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @Transform(({ value }: { value: unknown }) => Number(value ?? 20))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}

export class MyBooksQueryDto extends BookPageDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  title?: string;
  @ApiPropertyOptional({ enum: ['RECENT_READ'] })
  @IsOptional()
  @IsIn(['RECENT_READ'])
  sort?: 'RECENT_READ';
}

export class PublicBooksQueryDto extends MyBooksQueryDto {}

export class CatalogBookDto {
  @ApiProperty({ minLength: 1, maxLength: 100 }) @IsString() @MaxLength(100) title!: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  author?: string;
  @ApiPropertyOptional({ description: '10 或 13 位 ISBN' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[0-9-]+$/)
  isbn?: string;
}

export class ReviewBookDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsString()
  @Matches(/^(APPROVE|REJECT)$/)
  decision!: 'APPROVE' | 'REJECT';
}

export class PublicBookDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiPropertyOptional() author!: string | null;
  @ApiPropertyOptional() isbn!: string | null;
  @ApiProperty() source!: string;
  @ApiProperty() createdAt!: Date;
}

export class PublicBookPageDto extends BookPageDto {
  @ApiProperty({ type: [PublicBookDto] }) items!: PublicBookDto[];
  @ApiProperty() total!: number;
}

export class BookDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiPropertyOptional() author!: string | null;
  @ApiPropertyOptional() isbn!: string | null;
  @ApiPropertyOptional() coverFileId!: string | null;
  @ApiPropertyOptional() coverUrl!: string | null;
  @ApiPropertyOptional({ format: 'uuid' }) groupId!: string | null;
  @ApiPropertyOptional() contentFileId!: string | null;
  @ApiPropertyOptional() contentText!: string | null;
  @ApiProperty() source!: string;
  @ApiProperty() status!: string;
  @ApiProperty() visibility!: string;
  @ApiProperty() reviewStatus!: string;
  @ApiPropertyOptional() createdByUserId!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class BookReadDto extends BookDto {
  @ApiPropertyOptional({ nullable: true }) lastReadAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: () => BookContentFileDto })
  contentFile!: BookContentFileDto | null;
}

export class BookContentFileDto {
  @ApiProperty() mimeType!: string;
  @ApiProperty() originalName!: string;
}

export class BookContentAccessDto {
  @ApiProperty() url!: string;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() mimeType!: string;
  @ApiProperty() originalName!: string;
}

export class BookPreviewPageDto {
  @ApiProperty({ description: '页码，从 1 开始' }) page!: number;
  @ApiProperty({ description: '短期预览图地址，最多 60 秒' }) url!: string;
  @ApiProperty() expiresAt!: Date;
}

export class BookContentPreviewDto {
  @ApiProperty() pageCount!: number;
  @ApiProperty({ type: [BookPreviewPageDto] }) pages!: BookPreviewPageDto[];
  @ApiProperty() mimeType!: string;
  @ApiProperty() originalName!: string;
  @ApiProperty({ description: '是否因页数上限截断' }) truncated!: boolean;
}

export class BookPageResponseDto {
  @ApiProperty({ type: [BookDto] }) items!: BookDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
