import { ActivityStatus, type Prisma } from '@prisma/client';
import type { AuditService } from '../../infrastructure/audit/audit.service';
import type { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { effectiveActivity } from './activity-expiry.policy';

/** Caller holds the activity row lock; transition, audit and event share its transaction. */
export async function endActivityIfDue(
  tx: Prisma.TransactionClient,
  activity: { id: string; status: ActivityStatus; endAt: Date | null },
  now: Date,
  audit: AuditService,
  outbox: OutboxService,
): Promise<boolean> {
  if (
    activity.status !== ActivityStatus.PUBLISHED ||
    effectiveActivity(activity, now).status !== ActivityStatus.ENDED ||
    !activity.endAt
  )
    return false;
  const requestId = `activity_expiry_${activity.id}`;
  await tx.activity.update({
    where: { id: activity.id },
    data: { status: ActivityStatus.ENDED, endedAt: activity.endAt },
  });
  await audit.write(
    {
      action: 'ACTIVITY_END_EXPIRED',
      targetType: 'Activity',
      targetId: activity.id,
      requestId,
      metadata: { endedAt: activity.endAt.toISOString() },
    },
    tx,
  );
  await outbox.enqueue(
    {
      aggregateType: 'Activity',
      aggregateId: activity.id,
      eventType: 'Activity.Ended',
      version: 1,
      requestId,
      payload: {
        activityId: activity.id,
        status: 'ENDED',
        reason: 'EXPIRED',
        endedAt: activity.endAt.toISOString(),
      },
    },
    tx,
  );
  return true;
}
