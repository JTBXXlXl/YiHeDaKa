import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { ActivityService } from '../../src/modules/activity/activity.service';

/** A real plan fixture for tests of retained circle CHECKIN behavior. */
export async function retainedPlan(db: PrismaClient, groupId: string, creatorId: string) {
  const group = await db.group.findUnique({ where: { id: groupId } });
  if (!group) return randomUUID(); // Leave the real service to enforce object authorization.
  const creationKey = `retained-fixture-${groupId}`;
  return (
    await db.plan.upsert({
      where: { creatorId_creationKey: { creatorId, creationKey } },
      create: {
        groupId,
        creatorId,
        creationKey,
        creationHash: '0'.repeat(64),
        name: '保留流程测试计划',
        status: 'PUBLISHED',
        startDate: new Date('2020-01-01'),
        endDate: new Date('2099-12-31'),
        publishedAt: new Date(),
      },
      update: {},
    })
  ).id;
}

export async function createRetainedActivity(
  service: ActivityService,
  db: PrismaClient,
  ...args: Parameters<ActivityService['create']>
) {
  const [actor, input, ...rest] = args;
  return service.create(
    actor,
    {
      ...input,
      ...(input.groupId && !input.planId
        ? { planId: await retainedPlan(db, input.groupId, actor) }
        : {}),
    },
    ...rest,
  );
}

export async function removeRetainedPlans(db: PrismaClient, groupIds: string[]) {
  const plans = await db.plan.findMany({
    where: { groupId: { in: groupIds }, creationKey: { startsWith: 'retained-fixture-' } },
    select: { id: true },
  });
  const ids = plans.map((plan) => plan.id);
  const events = await db.outboxEvent.findMany({
    where: { aggregateId: { in: ids } },
    select: { id: true },
  });
  await db.processedEvent.deleteMany({
    where: { eventId: { in: events.map((event) => event.id) } },
  });
  await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { targetId: { in: ids } } });
  await db.planTaskChange.deleteMany({
    where: { OR: [{ fromPlanId: { in: ids } }, { toPlanId: { in: ids } }] },
  });
  await db.planRuleVersion.deleteMany({ where: { planId: { in: ids } } });
  await db.activity.updateMany({
    where: { planId: { in: ids } },
    data: { planId: null, requiredInPlan: null },
  });
  await db.plan.deleteMany({ where: { id: { in: ids } } });
}
