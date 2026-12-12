import { Injectable } from '@nestjs/common';
import { ActivityStatus, Prisma } from '@prisma/client';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

// Public Activity-domain operation called by Group dissolve inside its transaction.
@Injectable()
export class ActivityGroupLifecycleService {
  constructor(
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async endPublishedForDissolvedGroup(
    tx: Prisma.TransactionClient,
    groupId: string,
    actorId: string,
    requestId: string,
    endedAt: Date,
  ): Promise<number> {
    const activities = await tx.activity.findMany({
      where: { groupId, status: ActivityStatus.PUBLISHED },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const activity of activities) {
      await tx.activity.update({
        where: { id: activity.id },
        data: { status: ActivityStatus.ENDED, endedAt },
      });
      await this.audit.write(
        {
          actorId,
          action: 'ACTIVITY_END_GROUP_DISSOLVED',
          targetType: 'Activity',
          targetId: activity.id,
          requestId,
          metadata: { groupId },
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'Activity',
          aggregateId: activity.id,
          eventType: 'Activity.Ended',
          version: 1,
          requestId,
          payload: {
            actorId,
            activityId: activity.id,
            status: ActivityStatus.ENDED,
            reason: 'GROUP_DISSOLVED',
          },
        },
        tx,
      );
    }
    return activities.length;
  }
}
