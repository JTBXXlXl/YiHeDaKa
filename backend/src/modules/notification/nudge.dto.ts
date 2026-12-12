import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';

export class NudgeActivityPathDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export enum NudgeMode {
  SINGLE = 'SINGLE',
  INCOMPLETE = 'INCOMPLETE',
}
export class CreateNudgeDto {
  @ApiProperty({ enum: NudgeMode }) @IsEnum(NudgeMode) mode!: NudgeMode;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() recipientId?: string;
  @ApiPropertyOptional({ example: '2026-11-19' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  targetDate?: string;
}
