import { Module } from '@nestjs/common';
import { StatisticsCalibrationService } from './calibration.service';
import { StatisticsCalibrationScheduler, StatisticsCalibrationWorker } from './calibration.worker';

@Module({
  providers: [
    StatisticsCalibrationService,
    StatisticsCalibrationScheduler,
    StatisticsCalibrationWorker,
  ],
})
export class StatisticsCalibrationWorkerModule {}
