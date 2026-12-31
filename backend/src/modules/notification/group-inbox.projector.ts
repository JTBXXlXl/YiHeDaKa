import type { Prisma } from '@prisma/client';
import type { QueuedDomainEvent } from '../../infrastructure/outbox/outbox.types';

export const groupInboxKinds: Record<string, string> = {
  'Group.AdminGranted': 'GROUP_ADMIN_GRANTED',
  'Group.AdminRevoked': 'GROUP_ADMIN_REVOKED',
  'Group.OwnerTransferred': 'GROUP_OWNER_GRANTED',
  'Group.MemberRemoved': 'GROUP_REMOVED',
  'Group.MemberDisabled': 'GROUP_DISABLED',
  'Group.MemberEnabled': 'GROUP_ENABLED',
  'Group.MemberAutoEnabled': 'GROUP_ENABLED',
  'Group.JoinApproved': 'GROUP_JOIN_APPROVED',
  'Group.JoinRejected': 'GROUP_JOIN_REJECTED',
  'Group.MemberCapabilityGranted': 'GROUP_PERMISSION_GRANTED',
  'Group.MemberCapabilityRevoked': 'GROUP_PERMISSION_REVOKED',
};

export async function projectGroupInbox(event: QueuedDomainEvent, tx: Prisma.TransactionClient) {
  const data = event.payload;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  if (event.eventType === 'Activity.Published') {
    if (
      data.reason === 'REOPENED' ||
      data.openToMembers === false ||
      typeof data.actorId !== 'string'
    )
      return;
    await tx.$executeRaw`
      INSERT INTO inbox_messages (user_id,kind,dedupe_key,target_id)
      SELECT gm.user_id,'GROUP_ACTIVITY','GROUP_ACTIVITY:' || a.id::text || ':' || gm.user_id::text,a.id
      FROM activities a JOIN groups g ON g.id=a.group_id AND g.status='ACTIVE'
      JOIN group_members gm ON gm.group_id=g.id AND gm.status='ACTIVE'
      JOIN users u ON u.id=gm.user_id AND u.status='ACTIVE'
      WHERE a.id=${event.aggregateId}::uuid AND a.status='PUBLISHED' AND a.open_to_members
        AND gm.joined_at<=LEAST(a.published_at,${new Date(event.occurredAt)}::timestamptz)
        AND gm.user_id<>${data.actorId}::uuid
      ON CONFLICT (dedupe_key) DO NOTHING`;
    return;
  }
  const kind = groupInboxKinds[event.eventType];
  const target = data.targetUserId ?? data.userId;
  if (!kind || typeof target !== 'string') return;
  const notify = async (userId: string, type: string) => {
    const key = type + ':' + event.eventId + ':' + userId;
    await tx.$executeRaw`
      INSERT INTO inbox_messages (user_id,kind,dedupe_key,target_id)
      SELECT id,${type},${key},${event.aggregateId}::uuid FROM users
      WHERE id=${userId}::uuid AND status='ACTIVE'
      ON CONFLICT (dedupe_key) DO NOTHING`;
  };
  await notify(target, kind);
  if (
    event.eventType === 'Group.OwnerTransferred' &&
    typeof data.actorId === 'string' &&
    data.actorId !== target
  )
    await notify(data.actorId, 'GROUP_OWNER_SENT');
}
