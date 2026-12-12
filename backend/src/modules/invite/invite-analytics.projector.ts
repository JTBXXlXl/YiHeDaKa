import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { QueuedDomainEvent } from '../../infrastructure/outbox/outbox.types';

// Group review is the business source of truth. This projection can be replayed safely.
export async function projectGroupInviteReview(
  event: QueuedDomainEvent,
  tx: Prisma.TransactionClient,
) {
  const payload = event.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const applicationId = (payload as Record<string, unknown>).applicationId;
  if (typeof applicationId !== 'string') return;
  const claim = await tx.inviteClaim.findFirst({ where: { groupApplicationId: applicationId } });
  if (!claim) return;
  const approved = event.eventType === 'Group.JoinApproved';
  await tx.inviteEvent.upsert({
    where: {
      dedupeHash: createHash('sha256')
        .update(`group-review:${event.eventId}:${claim.id}`)
        .digest('hex'),
    },
    create: {
      inviteId: claim.inviteId,
      channelId: claim.channelId,
      visitorUserId: claim.userId,
      eventType: approved ? 'JOIN_SUCCESS' : 'REJECTED',
      occurredAt: new Date(event.occurredAt),
      dedupeHash: createHash('sha256')
        .update(`group-review:${event.eventId}:${claim.id}`)
        .digest('hex'),
    },
    update: {},
  });
}
