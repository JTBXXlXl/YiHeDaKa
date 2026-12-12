import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { FileModule } from '../file/file.module';
import { StatisticsModule } from '../statistics/statistics.module';
import { ExportService } from './export.service';
import { ExportSourceService } from './export-source.service';
import { ExportScheduler, ExportWorker } from './export.worker';

@Module({
  imports: [AuditModule, FileModule, StatisticsModule],
  providers: [ExportService, ExportSourceService, ExportScheduler, ExportWorker],
})
export class ExportWorkerModule {}
