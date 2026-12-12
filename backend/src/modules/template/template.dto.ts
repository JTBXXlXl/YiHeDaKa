import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import {
  ActivityJoinPolicy,
  ActivityType,
  ActivityVisibility,
  TemplateScope,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  IsISO8601,
} from 'class-validator';
import { ActivityRuleInputDto } from '../activity/activity.dto';

export class TemplatePathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class TemplateListDto {
  @ApiPropertyOptional({ enum: TemplateScope })
  @IsOptional()
  @IsEnum(TemplateScope)
  scope?: TemplateScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: ActivityType })
  @IsOptional()
  @IsEnum(ActivityType)
  activityType?: ActivityType;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}
export class CreateTemplateDto {
  @ApiProperty({ enum: TemplateScope, description: '用户端仅 PERSONAL/GROUP' })
  @IsEnum(TemplateScope)
  scope!: TemplateScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() groupId?: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty({ enum: ActivityType }) @IsEnum(ActivityType) activityType!: ActivityType;
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  titleTemplate!: string;
  @ApiPropertyOptional({ default: 'Asia/Shanghai' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
  @ApiPropertyOptional({ enum: ActivityVisibility })
  @IsOptional()
  @IsEnum(ActivityVisibility)
  visibility?: ActivityVisibility;
  @ApiPropertyOptional({ enum: ActivityJoinPolicy })
  @IsOptional()
  @IsEnum(ActivityJoinPolicy)
  joinPolicy?: ActivityJoinPolicy;
  @ApiPropertyOptional({ type: ActivityRuleInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ActivityRuleInputDto)
  rules?: ActivityRuleInputDto;
}
export class UpdateTemplateDto extends PartialType(
  OmitType(CreateTemplateDto, ['scope', 'groupId', 'activityType'] as const),
) {}
export class CreateFromTemplateDto {
  @ApiPropertyOptional({ description: '默认使用模板标题' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  title?: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description: '群组模板默认创建个人草稿；管理员可显式选择群组',
  })
  @IsOptional()
  @IsUUID()
  groupId?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  startAt?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  endAt?: string;
}
export class TemplateDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: TemplateScope }) scope!: TemplateScope;
  @ApiProperty({ enum: ActivityType }) activityType!: ActivityType;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) groupId!: string | null;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty() titleTemplate!: string;
  @ApiProperty({ type: 'object', additionalProperties: true }) ruleSnapshot!: object;
  @ApiProperty({ enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] }) status!: string;
  @ApiProperty() version!: number;
  @ApiProperty() usageCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}
export class TemplatePageDto {
  @ApiProperty({ type: [TemplateDto] }) items!: TemplateDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
