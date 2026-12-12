import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, Equals } from 'class-validator';

export class ConfirmAccountDeletionDto {
  @ApiProperty({ description: '必须为 true 才执行注销' })
  @IsBoolean()
  @Equals(true)
  confirm!: true;
}

export class AccountDeletionPreflightDto {
  @ApiProperty() canDelete!: boolean;
  @ApiProperty({ type: [String] }) blockers!: string[];
  @ApiPropertyOptional({ type: [String] }) groupOwnerIds?: string[];
  @ApiPropertyOptional({ type: [String] }) groupAdminIds?: string[];
}

export class AccountDeletionResultDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['DELETED'] }) status!: 'DELETED';
  @ApiProperty() deletedAt!: string;
}
