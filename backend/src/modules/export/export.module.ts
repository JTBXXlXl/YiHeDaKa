import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { FileModule } from '../file/file.module';
import { PlatformModule } from '../platform/platform.module';
import { StatisticsModule } from '../statistics/statistics.module';
import { ExportController, LocalExportController } from './export.controller';
import { StaffExportController } from './staff-export.controller';
import { ExportService } from './export.service';

@Module({
  imports: [AuthModule, AuditModule, FileModule, StatisticsModule, PlatformModule],
  controllers: [ExportController, LocalExportController, StaffExportController],
  providers: [ExportService],
  exports: [ExportService],
})
export class ExportModule {}

