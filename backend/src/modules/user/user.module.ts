import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FileModule } from '../file/file.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { UserController } from './user.controller';
import { UserProfileService } from './user-profile.service';

@Module({
  imports: [AuthModule, FileModule, ContentSafetyModule],
  controllers: [UserController],
  providers: [UserProfileService],
  exports: [UserProfileService],
})
export class UserModule {}
