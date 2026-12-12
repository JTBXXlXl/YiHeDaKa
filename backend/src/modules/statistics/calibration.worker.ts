import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { STATISTICS_CALIBRATION_QUEUE } from '../../infrastructure/queue/queue.constants';
import { StatisticsCalibrationService } from './calibration.service';

@Injectable()
export class StatisticsCalibrationScheduler implements OnModuleInit {
  constructor(@InjectQueue(STATISTICS_CALIBRATION_QUEUE) private readonly queue: Queue) {}
  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'statistics-daily-v1',
      { pattern: '15 2 * * *', tz: 'Asia/Shanghai' },
      {
        name: 'daily-calibration',
        data: {},
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      },
    );
  }
}

@Processor(STATISTICS_CALIBRATION_QUEUE, { concurrency: 1 })
export class StatisticsCalibrationWorker extends WorkerHost {
  private readonly logger = new Logger(StatisticsCalibrationWorker.name);
  constructor(private readonly calibration: StatisticsCalibrationService) {
    super();
  }

  async process(job: Job): Promise<{ pairsChecked: number; repairedPairs: number }> {
    const scheduledAt = new Date(job.opts.prevMillis ?? job.processedOn ?? Date.now());
    const result = await this.calibration.calibrate({ mode: 'DAILY', now: scheduledAt });
    if (result.differences > 0)
      this.logger.warn({
        event: 'statistics_calibration_difference',
        runKey: result.runKey,
        pairsChecked: result.pairsChecked,
        differences: result.differences,
        repairedPairs: result.repairedPairs,
      });
    else
      this.logger.log({
        event: 'statistics_calibration_completed',
        runKey: result.runKey,
        pairsChecked: result.pairsChecked,
      });
    return { pairsChecked: result.pairsChecked, repairedPairs: result.repairedPairs };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    if (!job) return;
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    this.logger.error({
      event: exhausted ? 'statistics_calibration_dead_lettered' : 'statistics_calibration_retry',
      jobId: job.id,
      attemptsMade: job.attemptsMade,
      errorCode: error.name,
    });
  }
}
