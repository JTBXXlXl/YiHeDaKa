import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import {
  MePlatformRolesController,
  StaffPlatformRolesController,
} from './platform.controller';
import { PlatformRoleService } from './platform-role.service';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [MePlatformRolesController, StaffPlatformRolesController],
  providers: [PlatformRoleService],
  exports: [PlatformRoleService],
})
export class PlatformModule {}
