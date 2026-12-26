import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  IsArray,
  ArrayMaxSize,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
} from 'class-validator';
import { GroupJoinPolicy, GroupRole, GroupVisibility } from '@prisma/client';

export class CreateGroupDto {
  @ApiProperty({ minLength: 2, maxLength: 60 })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(/\S/u)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() coverFileId?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 5 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(12, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ enum: GroupVisibility, default: GroupVisibility.PRIVATE })
  @IsOptional()
  @IsEnum(GroupVisibility)
  visibility?: GroupVisibility;

  @ApiPropertyOptional({ enum: GroupJoinPolicy, default: GroupJoinPolicy.APPROVAL })
  @IsOptional()
  @IsEnum(GroupJoinPolicy)
  joinPolicy?: GroupJoinPolicy;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  showMemberList?: boolean;
}

export class UpdateGroupDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 60 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(/\S/u)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() coverFileId?:
    | string
    | null;
  @ApiPropertyOptional({ type: [String], maxItems: 5 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(12, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ enum: GroupVisibility })
  @IsOptional()
  @IsEnum(GroupVisibility)
  visibility?: GroupVisibility;

  @ApiPropertyOptional({ enum: GroupJoinPolicy })
  @IsOptional()
  @IsEnum(GroupJoinPolicy)
  joinPolicy?: GroupJoinPolicy;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showMemberList?: boolean;
}

export class GroupIdDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class ApplicationIdDto extends GroupIdDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  applicationId!: string;
}

export class GroupPageDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class GroupSearchQueryDto extends GroupPageDto {
  @ApiPropertyOptional({ maxLength: 60 }) @IsOptional() @IsString() @MaxLength(60) q?: string;
}

export class GroupDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional() description?: string | null;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) coverFileId?: string | null;
  @ApiProperty({ type: [String] }) tags!: string[];
  @ApiPropertyOptional() ownerNickname?: string | null;
  @ApiPropertyOptional() ownerAvatarUrl?: string | null;
  @ApiProperty({ enum: GroupVisibility }) visibility!: GroupVisibility;
  @ApiPropertyOptional({ enum: GroupJoinPolicy }) joinPolicy?: GroupJoinPolicy;
  @ApiPropertyOptional() showMemberList?: boolean;
  @ApiPropertyOptional() status?: string;
  @ApiPropertyOptional() ownerId?: string;
  @ApiPropertyOptional() myRole?: string;
  @ApiPropertyOptional() applicationStatus?: string | null;
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: '本人未过期的待审申请 ID；无待审申请或游客为 null',
  })
  applicationId?: string | null;
  @ApiProperty() memberCount!: number;
}

export class GroupListPageDto {
  @ApiProperty({ type: [GroupDto] }) items!: GroupDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class GroupApplicationDto {
  @ApiPropertyOptional() id?: string;
  @ApiProperty() groupId!: string;
  @ApiProperty() userId!: string;
  @ApiProperty() status!: string;
  @ApiPropertyOptional() expiresAt?: Date;
  @ApiPropertyOptional({ nullable: true }) nickname?: string | null;
  @ApiPropertyOptional({ nullable: true }) avatarUrl?: string | null;
}

export class GroupMemberDto {
  @ApiProperty() userId!: string;
  @ApiProperty() role!: string;
  @ApiProperty() status!: string;
  @ApiProperty() joinedAt!: Date;
  @ApiPropertyOptional() nickname?: string | null;
  @ApiPropertyOptional() avatarUrl?: string | null;
}

export class GroupMembersPageDto {
  @ApiProperty({ type: [GroupMemberDto] }) items!: GroupMemberDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class GroupMemberSearchQueryDto extends GroupPageDto {
  @ApiPropertyOptional({ maxLength: 60, description: '按昵称模糊搜索，仅匹配当前圈有效成员' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional({ enum: GroupRole })
  @IsOptional()
  @IsEnum(GroupRole)
  role?: GroupRole;

  @ApiPropertyOptional({ format: 'uuid', description: '按圈内成员分组筛选' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class GroupApplicationsPageDto {
  @ApiProperty({ type: [GroupApplicationDto] }) items!: GroupApplicationDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
