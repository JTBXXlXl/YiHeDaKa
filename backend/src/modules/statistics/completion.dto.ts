import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ArrayUnique,
} from 'class-validator';

export class CompletionIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}

export class CompletionDateQueryDto {
  @ApiPropertyOptional({ example: '2026-11-18' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class GroupCompletionRuleDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty({ example: 'Asia/Shanghai' }) @IsString() timezone!: string;
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  taskIds!: string[];
}

export class CompletionResponseDto {
  @ApiProperty() scopeType!: string;
  @ApiProperty() scopeId!: string;
  @ApiProperty() businessDate!: string;
  @ApiProperty({ enum: ['NOT_CONFIGURED', 'NOT_REQUIRED', 'INCOMPLETE', 'COMPLETED'] })
  state!: string;
  @ApiProperty({ nullable: true }) ruleVersion!: number | null;
  @ApiProperty() requiredTaskCount!: number;
  @ApiProperty() completedTaskCount!: number;
  @ApiProperty() validSubmissionCount!: number;
}
