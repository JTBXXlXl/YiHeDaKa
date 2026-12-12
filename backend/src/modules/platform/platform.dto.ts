import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { PLATFORM_ROLES, type PlatformRole } from './platform-role.constants';

export class PlatformRoleUserDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
}

export class PlatformRoleMutationDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
  @ApiProperty({ enum: PLATFORM_ROLES })
  @IsIn([...PLATFORM_ROLES])
  role!: PlatformRole;
}
