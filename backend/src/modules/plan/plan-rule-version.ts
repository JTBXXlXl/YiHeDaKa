import { PlanStatus, Prisma } from '@prisma/client';
import { businessDateAt, nextBusinessDate } from '../statistics/completion-business-day';

export async function capturePlanRuleVersion(
  tx: Prisma.TransactionClient,
  planId: string,
  effectiveAt = new Date(),
) {
  const before = await tx.plan.findUniqueOrThrow({ where: { id: planId } });
  const advance = before.status === PlanStatus.PUBLISHED;
  const plan = advance
    ? await tx.plan.update({
        where: { id: planId },
        data: { ruleVersion: { increment: 1 }, ruleEffectiveAt: effectiveAt },
      })
    : before;
  const tasks = await tx.activity.findMany({
    where: { planId },
    select: { id: true, requiredInPlan: true },
    orderBy: { id: 'asc' },
  });
  const snapshot: Prisma.InputJsonObject = {
    timezone: plan.timezone,
    startDate: plan.startDate.toISOString().slice(0, 10),
    endDate: plan.endDate?.toISOString().slice(0, 10) ?? null,
    tasks: tasks.map((task) => ({
      activityId: task.id,
      requiredInPlan: task.requiredInPlan ?? true,
    })),
  };
  if (advance) {
    await tx.planRuleVersion.create({
      data: { planId, version: plan.ruleVersion, effectiveAt, snapshot },
    });
    const effectiveDay = nextBusinessDate(effectiveAt, plan.timezone);
    await tx.$executeRaw`UPDATE plan_rule_versions SET effective_business_date=${effectiveDay}::date
      WHERE plan_id=${planId}::uuid AND version=${plan.ruleVersion}`;
  } else {
    await tx.planRuleVersion.upsert({
      where: { planId_version: { planId, version: 1 } },
      create: { planId, version: 1, effectiveAt: plan.ruleEffectiveAt, snapshot },
      update: { snapshot },
    });
    const effectiveDay = businessDateAt(plan.ruleEffectiveAt, plan.timezone);
    await tx.$executeRaw`UPDATE plan_rule_versions SET effective_business_date=${effectiveDay}::date
      WHERE plan_id=${planId}::uuid AND version=1`;
  }
  return { version: plan.ruleVersion, effectiveAt: advance ? effectiveAt : plan.ruleEffectiveAt };
}
