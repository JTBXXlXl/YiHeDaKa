import { Injectable } from '@nestjs/common';
import { Prisma, type ActivityFrequencyType } from '@prisma/client';
import { businessDateAt, dateValue } from './completion-business-day';
import { requiredDay, type DailySchedule } from './daily-fact.policy';
import { tasksAreOptional } from './optional-task-policy';

type Scope = 'TASK' | 'PLAN' | 'GROUP';
export type CompletionFact = {
  scopeType: Scope;
  scopeId: string;
  userId: string;
  businessDate: Date;
  required: boolean;
  completed: boolean;
  leaderboardEligible: boolean;
  streakEligible: boolean;
  validSubmissionCount: number;
  leaderboardSubmissionCount: number;
  lastEligibleSubmissionAt: Date | null;
  dailyCompletedAt: Date | null;
  ruleVersion: number | null;
  requiredTaskIds: string[];
  completedTaskIds: string[];
};
type VersionRow = { version: number; snapshot: unknown };
type TaskSnapshot = {
  timezone: string;
  startAt: string;
  endAt: string | null;
  frequencyType: ActivityFrequencyType;
  weekdays: number[];
  customDates: string[];
  dailyStartTime: string | null;
  dailyEndTime: string | null;
};
type PlanSnapshot = {
  startDate: string;
  endDate: string | null;
  tasks: Array<{ activityId: string; requiredInPlan: boolean }>;
};
type GroupRuleRow = { version: number; enabled: boolean; taskIds: string[] };
const latest = (dates: Array<Date | null | undefined>) =>
  dates
    .filter((value): value is Date => Boolean(value))
    .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
const earliest = (dates: Array<Date | null | undefined>) =>
  dates
    .filter((value): value is Date => Boolean(value))
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

@Injectable()
export class CompletionFactService {
  private async projectDaily(tx: Prisma.TransactionClient, fact: CompletionFact) {
    const day = fact.businessDate;
    await tx.$executeRaw`INSERT INTO completion_leaderboard_daily
      (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
       leaderboard_eligible,streak_eligible,leaderboard_submission_count,
       last_eligible_submission_at,daily_completed_at,rule_version,source_updated_at)
      VALUES (${fact.scopeType},${fact.scopeId}::uuid,${fact.userId}::uuid,${day}::date,2,
        ${fact.required},${fact.completed},${fact.leaderboardEligible},${fact.streakEligible},
        ${fact.leaderboardSubmissionCount},${fact.lastEligibleSubmissionAt},${fact.dailyCompletedAt},
        ${fact.ruleVersion},CURRENT_TIMESTAMP)
      ON CONFLICT (scope_type,scope_id,user_id,business_date,metric_version) DO UPDATE SET
        required=EXCLUDED.required,completed=EXCLUDED.completed,
        leaderboard_eligible=EXCLUDED.leaderboard_eligible,streak_eligible=EXCLUDED.streak_eligible,
        leaderboard_submission_count=EXCLUDED.leaderboard_submission_count,
        last_eligible_submission_at=EXCLUDED.last_eligible_submission_at,
        daily_completed_at=EXCLUDED.daily_completed_at,
        rule_version=EXCLUDED.rule_version,
        source_updated_at=EXCLUDED.source_updated_at,updated_at=CURRENT_TIMESTAMP`;
    if (fact.scopeType === 'TASK') {
      const activity = await tx.activity.findUnique({
        where: { id: fact.scopeId },
        select: { groupId: true },
      });
      if (activity?.groupId) await this.projectGroupDaily(tx, activity.groupId, fact.userId, day);
    } else if (fact.scopeType === 'GROUP') {
      await this.projectGroupDaily(tx, fact.scopeId, fact.userId, day);
    }
  }

  private async projectGroupDaily(
    tx: Prisma.TransactionClient,
    groupId: string,
    userId: string,
    day: Date,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ count: number; source_at: Date | null; last_eligible_at: Date | null }>
    >`
      SELECT COALESCE(SUM(f.leaderboard_submission_count),0)::int AS count,
        MAX(f.updated_at) AS source_at,MAX(f.last_eligible_submission_at) AS last_eligible_at
      FROM completion_facts f JOIN activities a ON a.id=f.scope_id
      WHERE f.scope_type='TASK' AND a.group_id=${groupId}::uuid AND f.user_id=${userId}::uuid
        AND f.business_date=${day}::date AND f.metric_version=2`;
    const groupFact = await tx.$queryRaw<
      Array<{
        required: boolean;
        completed: boolean;
        leaderboard_eligible: boolean;
        streak_eligible: boolean;
        daily_completed_at: Date | null;
        rule_version: number | null;
        updated_at: Date;
      }>
    >`
      SELECT required,completed,leaderboard_eligible,streak_eligible,daily_completed_at,rule_version,updated_at FROM completion_facts
      WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid AND user_id=${userId}::uuid
        AND business_date=${day}::date AND metric_version=2`;
    const sourceAt =
      groupFact[0]?.updated_at && rows[0]?.source_at
        ? new Date(Math.max(groupFact[0].updated_at.getTime(), rows[0].source_at.getTime()))
        : (groupFact[0]?.updated_at ?? rows[0]?.source_at ?? new Date());
    await tx.$executeRaw`INSERT INTO completion_leaderboard_daily
      (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
       leaderboard_eligible,streak_eligible,leaderboard_submission_count,
       last_eligible_submission_at,daily_completed_at,rule_version,source_updated_at)
      VALUES ('GROUP',${groupId}::uuid,${userId}::uuid,${day}::date,2,
        ${groupFact[0]?.required ?? false},${groupFact[0]?.completed ?? false},
        ${groupFact[0]?.leaderboard_eligible ?? false},${groupFact[0]?.streak_eligible ?? false},
        ${rows[0]?.count ?? 0},${rows[0]?.last_eligible_at ?? null},
        ${groupFact[0]?.daily_completed_at ?? null},${groupFact[0]?.rule_version ?? null},${sourceAt})
      ON CONFLICT (scope_type,scope_id,user_id,business_date,metric_version) DO UPDATE SET
        required=EXCLUDED.required,completed=EXCLUDED.completed,
        leaderboard_eligible=EXCLUDED.leaderboard_eligible,streak_eligible=EXCLUDED.streak_eligible,
        leaderboard_submission_count=EXCLUDED.leaderboard_submission_count,
        last_eligible_submission_at=EXCLUDED.last_eligible_submission_at,
        daily_completed_at=EXCLUDED.daily_completed_at,
        rule_version=EXCLUDED.rule_version,
        source_updated_at=EXCLUDED.source_updated_at,updated_at=CURRENT_TIMESTAMP`;
  }

  private async write(tx: Prisma.TransactionClient, fact: CompletionFact) {
    await tx.$executeRaw`
      INSERT INTO completion_facts (scope_type,scope_id,user_id,business_date,metric_version,
        required,completed,leaderboard_eligible,streak_eligible,valid_submission_count,
        leaderboard_submission_count,last_eligible_submission_at,daily_completed_at,
        rule_version,required_task_ids,completed_task_ids)
      VALUES (${fact.scopeType},${fact.scopeId}::uuid,${fact.userId}::uuid,${fact.businessDate}::date,2,
        ${fact.required},${fact.completed},${fact.leaderboardEligible},${fact.streakEligible},
        ${fact.validSubmissionCount},${fact.leaderboardSubmissionCount},
        ${fact.lastEligibleSubmissionAt},${fact.dailyCompletedAt},${fact.ruleVersion},
        ${fact.requiredTaskIds}::uuid[],${fact.completedTaskIds}::uuid[])
      ON CONFLICT (scope_type,scope_id,user_id,business_date,metric_version) DO UPDATE SET
        required=EXCLUDED.required,completed=EXCLUDED.completed,
        leaderboard_eligible=EXCLUDED.leaderboard_eligible,
        streak_eligible=EXCLUDED.streak_eligible,
        valid_submission_count=EXCLUDED.valid_submission_count,
        leaderboard_submission_count=EXCLUDED.leaderboard_submission_count,
        last_eligible_submission_at=EXCLUDED.last_eligible_submission_at,
        daily_completed_at=EXCLUDED.daily_completed_at,
        rule_version=EXCLUDED.rule_version,required_task_ids=EXCLUDED.required_task_ids,
        completed_task_ids=EXCLUDED.completed_task_ids,updated_at=CURRENT_TIMESTAMP`;
    await this.projectDaily(tx, fact);
    return fact;
  }

  private async taskVersion(tx: Prisma.TransactionClient, activityId: string, day: string) {
    const versions = await tx.$queryRaw<VersionRow[]>`
      SELECT version,snapshot FROM activity_rule_versions
      WHERE activity_id=${activityId}::uuid AND effective_business_date<=${day}::date
      ORDER BY effective_business_date DESC,version DESC LIMIT 1`;
    return versions[0] ?? null;
  }

  async task(tx: Prisma.TransactionClient, activityId: string, userId: string, day: string) {
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      include: {
        rule: true,
        members: { where: { userId } },
        group: { include: { members: { where: { userId } } } },
      },
    });
    if (!activity || activity.type !== 'CHECKIN') return null;
    const captured = await this.taskVersion(tx, activityId, day);
    const versionCount = captured
      ? 1
      : await tx.activityRuleVersion.count({ where: { activityId } });
    const version =
      captured ??
      (versionCount === 0 && activity.rule
        ? {
            version: activity.rule.version,
            snapshot: {
              timezone: activity.timezone,
              startAt: activity.startAt.toISOString(),
              endAt: activity.endAt?.toISOString() ?? null,
              frequencyType: activity.rule.frequencyType,
              weekdays: activity.rule.weekdays,
              customDates: activity.rule.customDates,
              dailyStartTime: activity.rule.dailyStartTime,
              dailyEndTime: activity.rule.dailyEndTime,
            },
          }
        : null);
    if (!version) return null;
    const snapshot = version.snapshot as TaskSnapshot;
    const member = activity.group ? activity.group.members[0] : activity.members[0];
    const hasMembership = Boolean(
      member &&
        member.joinedAt &&
        day >= businessDateAt(member.joinedAt, snapshot.timezone) &&
        (!member.leftAt || day <= businessDateAt(member.leftAt, snapshot.timezone)),
    );
    const published = Boolean(
      activity.status !== 'DRAFT' &&
        day >= businessDateAt(activity.publishedAt ?? activity.startAt, snapshot.timezone) &&
        (!activity.endedAt || day <= businessDateAt(activity.endedAt, snapshot.timezone)),
    );
    const schedule: DailySchedule = {
      timezone: snapshot.timezone,
      startAt: new Date(snapshot.startAt),
      endAt: snapshot.endAt ? new Date(snapshot.endAt) : null,
      frequencyType: snapshot.frequencyType,
      weekdays: snapshot.weekdays,
      customDates: snapshot.customDates,
      dailyStartTime: snapshot.dailyStartTime,
      dailyEndTime: snapshot.dailyEndTime,
      joinedAt: member?.joinedAt ?? null,
      leftAt: member?.leftAt ?? null,
    };
    const required = hasMembership && published && requiredDay(schedule, day);
    const submissions = await tx.checkinSubmission.findMany({
      where: { activityId, userId, targetDate: dateValue(day), status: 'VALID' },
      include: { makeupRecord: true },
    });
    const eligible = submissions.filter(
      (row) => !row.makeupRecord || row.makeupRecord.countForLeaderboard,
    );
    const streak = submissions.some((row) => !row.makeupRecord || row.makeupRecord.countForStreak);
    const completed = required && submissions.length > 0;
    return this.write(tx, {
      scopeType: 'TASK',
      scopeId: activityId,
      userId,
      businessDate: dateValue(day),
      required,
      completed,
      leaderboardEligible: completed && eligible.length > 0,
      streakEligible: completed && streak,
      validSubmissionCount: submissions.length,
      leaderboardSubmissionCount: eligible.length,
      lastEligibleSubmissionAt: latest(eligible.map((row) => row.submittedAt)),
      dailyCompletedAt: completed ? earliest(eligible.map((row) => row.submittedAt)) : null,
      ruleVersion: version.version,
      requiredTaskIds: required ? [activityId] : [],
      completedTaskIds: completed ? [activityId] : [],
    });
  }

  private async planVersion(tx: Prisma.TransactionClient, planId: string, day: string) {
    const versions = await tx.$queryRaw<VersionRow[]>`
      SELECT version,snapshot FROM plan_rule_versions
      WHERE plan_id=${planId}::uuid AND effective_business_date<=${day}::date
      ORDER BY effective_business_date DESC,version DESC LIMIT 1`;
    return versions[0] ?? null;
  }

  async plan(tx: Prisma.TransactionClient, planId: string, userId: string, day: string) {
    const plan = await tx.plan.findUnique({
      where: { id: planId },
      include: { group: { include: { members: { where: { userId } } } } },
    });
    if (!plan) return null;
    const version = await this.planVersion(tx, planId, day);
    if (!version) return null;
    const snapshot = version.snapshot as PlanSnapshot;
    const membership = plan.group.members[0];
    const activeOnDay = Boolean(
      membership &&
        day >= businessDateAt(membership.joinedAt, plan.timezone) &&
        (!membership.leftAt || day <= businessDateAt(membership.leftAt, plan.timezone)),
    );
    const inWindow = Boolean(
      plan.status !== 'DRAFT' &&
        day >= businessDateAt(plan.publishedAt ?? plan.startDate, plan.timezone) &&
        (!plan.endedAt || day <= businessDateAt(plan.endedAt, plan.timezone)) &&
        day >= snapshot.startDate &&
        (!snapshot.endDate || day <= snapshot.endDate),
    );
    const taskFacts = await Promise.all(
      snapshot.tasks.map((item) => this.task(tx, item.activityId, userId, day)),
    );
    const requiredTaskIds =
      activeOnDay && inWindow && !tasksAreOptional(day)
        ? snapshot.tasks
            .filter((item, index) => item.requiredInPlan && taskFacts[index]?.required)
            .map((item) => item.activityId)
        : [];
    const completedTaskIds = requiredTaskIds.filter(
      (id) => taskFacts.find((fact) => fact?.scopeId === id)?.completed,
    );
    const required = requiredTaskIds.length > 0;
    const completed = required && completedTaskIds.length === requiredTaskIds.length;
    return this.write(tx, {
      scopeType: 'PLAN',
      scopeId: planId,
      userId,
      businessDate: dateValue(day),
      required,
      completed,
      leaderboardEligible:
        completed &&
        requiredTaskIds.every(
          (id) => taskFacts.find((fact) => fact?.scopeId === id)?.leaderboardEligible,
        ),
      streakEligible:
        completed &&
        requiredTaskIds.every(
          (id) => taskFacts.find((fact) => fact?.scopeId === id)?.streakEligible,
        ),
      validSubmissionCount: taskFacts.reduce(
        (sum, fact) => sum + (fact?.validSubmissionCount ?? 0),
        0,
      ),
      leaderboardSubmissionCount: taskFacts.reduce(
        (sum, fact) => sum + (fact?.leaderboardSubmissionCount ?? 0),
        0,
      ),
      lastEligibleSubmissionAt: latest(taskFacts.map((fact) => fact?.lastEligibleSubmissionAt)),
      dailyCompletedAt: completed
        ? latest(
            requiredTaskIds.map(
              (id) => taskFacts.find((fact) => fact?.scopeId === id)?.dailyCompletedAt,
            ),
          )
        : null,
      ruleVersion: version.version,
      requiredTaskIds,
      completedTaskIds,
    });
  }

  async group(tx: Prisma.TransactionClient, groupId: string, userId: string, day: string) {
    const rows = await tx.$queryRaw<GroupRuleRow[]>`
      SELECT version,enabled,task_ids AS "taskIds" FROM group_completion_rule_versions
      WHERE group_id=${groupId}::uuid AND effective_business_date<=${day}::date
      ORDER BY effective_business_date DESC,version DESC LIMIT 1`;
    const rule = rows[0];
    if (tasksAreOptional(day) || !rule || !rule.enabled) {
      await tx.$executeRaw`DELETE FROM completion_facts WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid
        AND user_id=${userId}::uuid AND business_date=${day}::date AND metric_version=2`;
      await this.projectGroupDaily(tx, groupId, userId, dateValue(day));
      return null;
    }
    const group = await tx.group.findUnique({
      where: { id: groupId },
      include: { members: { where: { userId } } },
    });
    const membership = group?.members[0];
    const timezone = await tx.$queryRaw<Array<{ timezone: string }>>`
      SELECT timezone FROM group_completion_rule_versions WHERE group_id=${groupId}::uuid AND version=${rule.version}`;
    const activeOnDay = Boolean(
      membership &&
        day >= businessDateAt(membership.joinedAt, timezone[0].timezone) &&
        (!membership.leftAt || day <= businessDateAt(membership.leftAt, timezone[0].timezone)),
    );
    const facts = await Promise.all(rule.taskIds.map((id) => this.task(tx, id, userId, day)));
    const requiredTaskIds = activeOnDay
      ? rule.taskIds.filter((id, index) => facts[index]?.required)
      : [];
    const completedTaskIds = requiredTaskIds.filter(
      (id) => facts.find((fact) => fact?.scopeId === id)?.completed,
    );
    const required = requiredTaskIds.length > 0;
    const completed = required && completedTaskIds.length === requiredTaskIds.length;
    return this.write(tx, {
      scopeType: 'GROUP',
      scopeId: groupId,
      userId,
      businessDate: dateValue(day),
      required,
      completed,
      leaderboardEligible:
        completed &&
        requiredTaskIds.every(
          (id) => facts.find((fact) => fact?.scopeId === id)?.leaderboardEligible,
        ),
      streakEligible:
        completed &&
        requiredTaskIds.every((id) => facts.find((fact) => fact?.scopeId === id)?.streakEligible),
      validSubmissionCount: facts.reduce((sum, fact) => sum + (fact?.validSubmissionCount ?? 0), 0),
      leaderboardSubmissionCount: facts.reduce(
        (sum, fact) => sum + (fact?.leaderboardSubmissionCount ?? 0),
        0,
      ),
      lastEligibleSubmissionAt: latest(facts.map((fact) => fact?.lastEligibleSubmissionAt)),
      dailyCompletedAt: completed
        ? latest(
            requiredTaskIds.map(
              (id) => facts.find((fact) => fact?.scopeId === id)?.dailyCompletedAt,
            ),
          )
        : null,
      ruleVersion: rule.version,
      requiredTaskIds,
      completedTaskIds,
    });
  }

  async sync(tx: Prisma.TransactionClient, activityId: string, userId: string, day: string) {
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      select: { groupId: true },
    });
    if (!activity) return;
    await this.task(tx, activityId, userId, day);
    if (activity.groupId) {
      const plans = await tx.plan.findMany({
        where: { groupId: activity.groupId },
        select: { id: true },
      });
      for (const plan of plans) {
        const version = await this.planVersion(tx, plan.id, day);
        if (
          (version?.snapshot as PlanSnapshot | undefined)?.tasks.some(
            (item) => item.activityId === activityId,
          )
        )
          await this.plan(tx, plan.id, userId, day);
      }
      await this.group(tx, activity.groupId, userId, day);
    }
  }
}
