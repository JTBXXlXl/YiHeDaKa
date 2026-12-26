import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FileModule } from '../file/file.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { UserController } from './user.controller';
import { UserProfileService } from './user-profile.service';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { UserThemeController } from './user-theme.controller';
import { UserThemeService } from './user-theme.service';

@Module({
  imports: [AuthModule, FileModule, ContentSafetyModule, AuditModule],
  controllers: [UserController, UserThemeController],
  providers: [UserProfileService, UserThemeService],
  exports: [UserProfileService],
})
export class UserModule {}
