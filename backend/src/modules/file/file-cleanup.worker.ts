import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { FileCleanupService } from './file-cleanup.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';

@Injectable()
export class FileCleanupWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileCleanupWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly cleanup: FileCleanupService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), 60_000);
    void this.tick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const queued = await this.cleanup.enqueueExpired();
      const deleted = await this.cleanup.processDue();
      const leases = await this.cleanup.cleanupExpiredUploadLeases();
      const expiredDrafts = await this.drafts.cleanupExpired();
      if (queued || deleted || leases || expiredDrafts)
        this.logger.log({ event: 'file_cleanup_tick', queued, deleted, leases, expiredDrafts });
    } catch (error) {
      this.logger.error({
        event: 'file_cleanup_tick_failed',
        errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
      });
    } finally {
      this.running = false;
    }
  }
}
