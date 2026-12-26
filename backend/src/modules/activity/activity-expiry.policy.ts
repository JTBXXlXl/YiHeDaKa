import { ActivityStatus, type Prisma } from '@prisma/client';

// Read paths use the same deadline even before the worker persists the transition.
export function effectiveActivity<T extends { status: ActivityStatus; endAt: Date | null }>(
  activity: T,
  now: Date,
): T {
  return activity.status === ActivityStatus.PUBLISHED && activity.endAt && activity.endAt <= now
    ? { ...activity, status: ActivityStatus.ENDED, endedAt: activity.endAt }
    : activity;
}

export function effectiveActivityStatusFilter(
  status: ActivityStatus | undefined,
  now: Date,
): Prisma.ActivityWhereInput {
  if (status === ActivityStatus.PUBLISHED)
    return { status, OR: [{ endAt: null }, { endAt: { gt: now } }] };
  if (status === ActivityStatus.ENDED)
    return { OR: [{ status }, { status: ActivityStatus.PUBLISHED, endAt: { lte: now } }] };
  return status ? { status } : {};
}
