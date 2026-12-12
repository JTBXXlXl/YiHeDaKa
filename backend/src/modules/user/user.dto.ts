import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UserProfileDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['ACTIVE', 'DISABLED', 'DELETED'] })
  status!: string;

  @ApiProperty({ nullable: true })
  nickname!: string | null;

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ nullable: true })
  bio!: string | null;
}

export class UpdateUserProfileDto {
  @ApiPropertyOptional({ description: '展示用昵称，1–80 字' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  nickname?: string;

  @ApiPropertyOptional({
    description: '头像 fileId（或可解析的本地文件 URL）；传 null 可清除。服务端落库为 fileId，读取时再签发短链',
    nullable: true,
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(512)
  avatarUrl?: string | null;

  @ApiPropertyOptional({
    description: '个人描述，最多 200 字；传 null 可清除',
    nullable: true,
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(200)
  bio?: string | null;
}
