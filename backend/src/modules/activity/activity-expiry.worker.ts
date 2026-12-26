import {
  Injectable,
  Logger,
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { ActivityExpiryService } from './activity-expiry.service';

@Injectable()
export class ActivityExpiryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ActivityExpiryWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly expiry: ActivityExpiryService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  private tick(): void {
    this.running ??= this.expiry
      .processDue()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error({
          event: 'activity_expiry_failed',
          errorCode: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
        });
      })
      .finally(() => {
        this.running = undefined;
      });
  }
}

@Module({
  imports: [AuditModule, OutboxModule],
  providers: [ActivityExpiryService, ActivityExpiryWorker],
})
export class ActivityExpiryWorkerModule {}
