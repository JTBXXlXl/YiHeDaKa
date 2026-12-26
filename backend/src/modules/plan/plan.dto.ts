import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PlanStatus } from '@prisma/client';

export class GroupPlanPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() groupId!: string;
}

export class PlanPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class PlanTaskPathDto extends PlanPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() activityId!: string;
}

export class CreatePlanDto {
  @ApiProperty({ minLength: 2, maxLength: 60 })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(/\S/u)
  name!: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) goal?: string;
  @ApiPropertyOptional({ example: 'Asia/Shanghai' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
  @ApiProperty({ example: '2026-11-18' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;
  @ApiPropertyOptional({ example: '2026-12-18' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string;
}

export class UpdatePlanDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 60 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(/\S/u)
  name?: string;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) goal?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) timezone?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?:
    | string
    | null;
}

export class PlanPageDto {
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

export class PlanBindDto {
  @ApiPropertyOptional({ deprecated: true, default: false })
  @IsOptional()
  @IsBoolean()
  requiredInPlan?: boolean;
}

export class PlanRequiredDto {
  @ApiProperty() @IsBoolean() requiredInPlan!: boolean;
}

export class PlanTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() openToMembers!: boolean;
  @ApiProperty() title!: string;
  @ApiProperty() status!: string;
  @ApiProperty() requiredInPlan!: boolean;
}

export class PlanDto {
  @ApiProperty() id!: string;
  @ApiProperty() groupId!: string;
  @ApiProperty() creatorId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional() goal?: string | null;
  @ApiProperty() timezone!: string;
  @ApiProperty() startDate!: string;
  @ApiPropertyOptional() endDate?: string | null;
  @ApiProperty({ enum: PlanStatus }) status!: PlanStatus;
  @ApiProperty() ruleVersion!: number;
  @ApiProperty() ruleEffectiveAt!: Date;
  @ApiProperty() taskCount!: number;
  @ApiPropertyOptional({ type: [PlanTaskDto] }) tasks?: PlanTaskDto[];
}

export class PlanListDto {
  @ApiProperty({ type: [PlanDto] }) items!: PlanDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class PlanTaskListDto {
  @ApiProperty({ type: [PlanTaskDto] }) items!: PlanTaskDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}
