import { Prisma } from '@prisma/client';
import { businessDateAt, nextBusinessDate } from '../statistics/completion-business-day';

export async function captureActivityRuleVersion(
  tx: Prisma.TransactionClient,
  activityId: string,
  advance: boolean,
  effectiveAt = new Date(),
) {
  const activity = await tx.activity.findUniqueOrThrow({ where: { id: activityId } });
  const rule = advance
    ? await tx.activityRule.update({
        where: { activityId },
        data: { version: { increment: 1 }, effectiveAt },
      })
    : await tx.activityRule.findUniqueOrThrow({ where: { activityId } });
  const snapshot: Prisma.InputJsonObject = {
    timezone: activity.timezone,
    startAt: activity.startAt.toISOString(),
    endAt: activity.endAt?.toISOString() ?? null,
    targetCheckinDays: activity.targetCheckinDays,
    frequencyType: rule.frequencyType,
    weekdays: rule.weekdays,
    customDates: rule.customDates,
    dailyStartTime: rule.dailyStartTime,
    dailyEndTime: rule.dailyEndTime,
    dailySubmissionLimit: rule.dailySubmissionLimit,
    contentRule: rule.contentRule as Prisma.InputJsonValue,
    allowViewOthers: rule.allowViewOthers,
  };
  if (advance) {
    await tx.activityRuleVersion.create({
      data: { activityId, version: rule.version, effectiveAt, snapshot },
    });
    const effectiveDay = nextBusinessDate(effectiveAt, activity.timezone);
    await tx.$executeRaw`UPDATE activity_rule_versions SET effective_business_date=${effectiveDay}::date
      WHERE activity_id=${activityId}::uuid AND version=${rule.version}`;
  } else {
    await tx.activityRuleVersion.upsert({
      where: { activityId_version: { activityId, version: rule.version } },
      create: { activityId, version: rule.version, effectiveAt: rule.effectiveAt, snapshot },
      update: { snapshot },
    });
    const effectiveDay = businessDateAt(rule.effectiveAt, activity.timezone);
    await tx.$executeRaw`UPDATE activity_rule_versions SET effective_business_date=${effectiveDay}::date
      WHERE activity_id=${activityId}::uuid AND version=${rule.version}`;
  }
  return { version: rule.version, effectiveAt: rule.effectiveAt };
}
