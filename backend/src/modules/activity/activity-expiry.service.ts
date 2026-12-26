import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { endActivityIfDue } from './activity-expiry-transition';

@Injectable()
export class ActivityExpiryService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async processDue(now = new Date()): Promise<number> {
    return this.db.$transaction(
      async (tx) => {
        // Row locks serialize expiry with owner edits/end and group dissolution.
        // Multiple workers claim disjoint batches; failed transactions remain retryable.
        const rows = await tx.$queryRaw<Array<{ id: string; endAt: Date }>>`
        SELECT id, end_at AS "endAt" FROM activities
        WHERE status = 'PUBLISHED' AND end_at <= ${now}
        ORDER BY end_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
      `;
        for (const activity of rows) {
          await endActivityIfDue(
            tx,
            { ...activity, status: 'PUBLISHED' },
            now,
            this.audit,
            this.outbox,
          );
        }
        return rows.length;
      },
      { timeout: 15_000 },
    );
  }
}
