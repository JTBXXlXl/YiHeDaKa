import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { captureActivityRuleVersion } from '../src/modules/activity/activity-rule-version';
import { capturePlanRuleVersion } from '../src/modules/plan/plan-rule-version';
import {
  businessDateAt,
  nextBusinessDate,
} from '../src/modules/statistics/completion-business-day';
import { CompletionFactService } from '../src/modules/statistics/completion-fact.service';
import { CompletionService } from '../src/modules/statistics/completion.service';
import { CompletionCalibrationService } from '../src/modules/statistics/completion-calibration.service';
import { CompletionLeaderboardCalibrationService } from '../src/modules/statistics/completion-leaderboard-calibration.service';
import { CompletionLeaderboardService } from '../src/modules/group/completion-leaderboard.service';
import {
  CompletionLeaderboardMetric,
  CompletionLeaderboardPeriod,
  CompletionLeaderboardScope,
} from '../src/modules/group/completion-leaderboard.dto';
import { DailyFactService } from '../src/modules/statistics/daily-fact.service';
import { GroupCompletionStatisticsService } from '../src/modules/statistics/group-completion-statistics.service';
import {
  GroupCompletionStatsPeriod,
  GroupCompletionStatsScope,
} from '../src/modules/statistics/group-completion-statistics.dto';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

const stubAvatars = {
  presentMany: (values: Array<string | null>) => Promise.resolve(values),
} as AvatarUrlPresenter;

describe('M14-BE-01 completion facts', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const service = new CompletionService(
    client,
    new AuditService(client),
    new CompletionFactService(),
  );
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const groupId = randomUUID();
  const planId = randomUUID();
  const firstTask = randomUUID();
  const secondTask = randomUUID();
  const firstEntry = randomUUID();
  const secondEntry = randomUUID();
  const categoryId = randomUUID();
  const today = businessDateAt(new Date(), 'Asia/Shanghai');
  const tomorrow = nextBusinessDate(new Date(), 'Asia/Shanghai');

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberId].map((id) => ({ id, openid: `completion-${id}` })),
    });
    await db.group.create({
      data: {
        id: groupId,
        ownerId,
        name: '完成测试圈',
        members: {
          create: [
            { userId: ownerId, role: 'OWNER' },
            { userId: memberId, role: 'MEMBER' },
          ],
        },
      },
    });
    await db.plan.create({
      data: {
        id: planId,
        groupId,
        creatorId: ownerId,
        creationKey: `completion-${planId}`,
        creationHash: 'd'.repeat(64),
        name: '双任务计划',
        startDate: new Date(`${today}T00:00:00Z`),
        timezone: 'Asia/Shanghai',
      },
    });
    for (const id of [firstTask, secondTask]) {
      await db.activity.create({
        data: {
          id,
          ownerId,
          groupId,
          planId,
          requiredInPlan: true,
          type: 'CHECKIN',
          title: '必做任务',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          startAt: new Date(Date.now() - 86400000),
          members: { create: { userId: memberId, status: 'ACTIVE', joinedAt: new Date() } },
          rule: {
            create: {
              frequencyType: 'DAILY',
              dailySubmissionLimit: 3,
              contentRule: {
                text: { enabled: true, required: false, maxLength: 5000 },
                minimumContentTypes: 1,
              },
            },
          },
        },
      });
      await db.$transaction(async (tx) => captureActivityRuleVersion(tx, id, false));
    }
    await db.$transaction(async (tx) => capturePlanRuleVersion(tx, planId));
    await db.plan.update({
      where: { id: planId },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    for (const [id, activityId] of [
      [firstEntry, firstTask],
      [secondEntry, secondTask],
    ]) {
      await db.checkinSubmission.create({
        data: {
          id,
          activityId,
          userId: memberId,
          targetDate: new Date(`${today}T00:00:00Z`),
          submittedAt: new Date(),
          idempotencyKey: `completion-${randomUUID()}`,
          requestHash: 'c'.repeat(64),
          versions: {
            create: {
              versionNo: 1,
              title: '记录',
              contentText: '内容',
              changeType: 'CREATE',
              createdBy: memberId,
            },
          },
        },
      });
    }
  });

  afterAll(async () => {
    await db.$executeRaw`DELETE FROM group_member_category_assignments WHERE category_id=${categoryId}::uuid`;
    await db.$executeRaw`DELETE FROM group_member_categories WHERE id=${categoryId}::uuid`;
    await db.$executeRaw`DELETE FROM completion_leaderboard_daily WHERE scope_id IN (${firstTask}::uuid,${secondTask}::uuid,${planId}::uuid,${groupId}::uuid)`;
    await db.auditLog.deleteMany({ where: { actorId: ownerId } });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: [firstEntry, secondEntry] } },
    });
    await db.checkinSubmission.deleteMany({ where: { id: { in: [firstEntry, secondEntry] } } });
    await db.activityRuleVersion.deleteMany({
      where: { activityId: { in: [firstTask, secondTask] } },
    });
    await db.activityRule.deleteMany({ where: { activityId: { in: [firstTask, secondTask] } } });
    await db.userActivityDailyStat.deleteMany({
      where: { activityId: { in: [firstTask, secondTask] } },
    });
    await db.activityMember.deleteMany({ where: { activityId: { in: [firstTask, secondTask] } } });
    await db.activity.deleteMany({ where: { id: { in: [firstTask, secondTask] } } });
    await db.planRuleVersion.deleteMany({ where: { planId } });
    await db.plan.delete({ where: { id: planId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('keeps plans voluntary while task records and counts follow delete and restore', async () => {
    await db.checkinSubmission.update({
      where: { id: secondEntry },
      data: { status: 'DELETED', deletedAt: new Date(), deletedBy: memberId },
    });
    await db.$transaction(async (tx) =>
      new DailyFactService().sync(tx, secondTask, memberId, new Date(`${today}T00:00:00Z`)),
    );
    const stored = await db.$queryRaw<Array<{ completed: boolean }>>`
      SELECT completed FROM completion_facts WHERE scope_type='PLAN' AND scope_id=${planId}::uuid
        AND user_id=${memberId}::uuid AND business_date=${today}::date`;
    expect(stored[0].completed).toBe(false);
    const projectedAfterDelete = await db.$queryRaw<
      Array<{ leaderboard_submission_count: number }>
    >`
      SELECT leaderboard_submission_count FROM completion_leaderboard_daily
      WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid AND user_id=${memberId}::uuid
        AND business_date=${today}::date`;
    expect(projectedAfterDelete[0].leaderboard_submission_count).toBe(1);
    expect((await service.get('PLAN', planId, memberId, today)).state).toBe('NOT_REQUIRED');
    expect((await service.get('TASK', firstTask, memberId, today)).state).toBe('COMPLETED');
    await db.checkinSubmission.update({
      where: { id: secondEntry },
      data: { status: 'VALID', deletedAt: null, deletedBy: null },
    });
    const complete = await service.get('PLAN', planId, memberId, today);
    expect(complete).toMatchObject({
      state: 'NOT_REQUIRED',
      requiredTaskCount: 0,
      completedTaskCount: 0,
      validSubmissionCount: 2,
    });
    const projectedAfterRestore = await db.$queryRaw<
      Array<{ leaderboard_submission_count: number }>
    >`
      SELECT leaderboard_submission_count FROM completion_leaderboard_daily
      WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid AND user_id=${memberId}::uuid
        AND business_date=${today}::date`;
    expect(projectedAfterRestore[0].leaderboard_submission_count).toBe(2);
    await db.checkinSubmission.update({ where: { id: secondEntry }, data: { status: 'VOIDED' } });
    expect((await service.get('PLAN', planId, memberId, today)).state).toBe('NOT_REQUIRED');
    await db.checkinSubmission.update({ where: { id: secondEntry }, data: { status: 'VALID' } });
  });

  it('does not let a legacy client re-enable group required tasks and keeps owner authorization', async () => {
    expect((await service.get('GROUP', groupId, memberId, today)).state).toBe('NOT_CONFIGURED');
    const configured = await service.configureGroup(
      groupId,
      ownerId,
      { enabled: true, timezone: 'Asia/Shanghai', taskIds: [firstTask, secondTask] },
      'req-configure',
    );
    expect(configured.version).toBe(1);
    expect(configured).toMatchObject({ enabled: false, taskIds: [] });
    expect(configured.effectiveBusinessDate.toISOString().slice(0, 10)).toBe(tomorrow);
    expect((await service.get('GROUP', groupId, memberId, today)).state).toBe('NOT_CONFIGURED');
    expect((await service.get('GROUP', groupId, memberId, tomorrow)).state).toBe('NOT_CONFIGURED');
    // Existing enabled configurations also cannot impose requirements after retirement.
    await db.$executeRaw`UPDATE group_completion_rule_versions SET enabled=true,task_ids=ARRAY[${firstTask}::uuid]
      WHERE group_id=${groupId}::uuid`;
    expect((await service.get('GROUP', groupId, memberId, tomorrow)).state).toBe('NOT_CONFIGURED');
    await expect(
      service.configureGroup(
        groupId,
        memberId,
        { enabled: false, timezone: 'Asia/Shanghai', taskIds: [] },
        'req-denied',
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('ignores legacy required snapshots today and captures optional-only versions for tomorrow', async () => {
    await db.activity.update({ where: { id: secondTask }, data: { requiredInPlan: false } });
    await db.$transaction(async (tx) => capturePlanRuleVersion(tx, planId));
    const current = await service.get('PLAN', planId, memberId, today);
    const future = await service.get('PLAN', planId, memberId, tomorrow);
    expect(current.requiredTaskCount).toBe(0);
    expect(future.requiredTaskCount).toBe(0);
    expect(future.ruleVersion).toBe(2);
  });

  it('preserves pre-retirement plan/group requirements when rebuilding historical business days', async () => {
    const day = '2026-12-15';
    const started = new Date('2026-12-14T00:00:00Z');
    await expect(
      db.$transaction(
        async (tx) => {
          await tx.groupMember.updateMany({ where: { groupId }, data: { joinedAt: started } });
          await tx.plan.update({
            where: { id: planId },
            data: { startDate: started, publishedAt: started },
          });
          await tx.activity.updateMany({
            where: { id: { in: [firstTask, secondTask] } },
            data: { startAt: started, publishedAt: started },
          });
          await tx.activityRuleVersion.updateMany({
            where: { activityId: { in: [firstTask, secondTask] } },
            data: {
              snapshot: {
                timezone: 'Asia/Shanghai',
                startAt: started.toISOString(),
                endAt: null,
                frequencyType: 'DAILY',
                weekdays: [],
                customDates: [],
                dailyStartTime: null,
                dailyEndTime: null,
              },
            },
          });
          await tx.planRuleVersion.updateMany({
            where: { planId },
            data: {
              snapshot: {
                timezone: 'Asia/Shanghai',
                startDate: '2026-12-14',
                endDate: null,
                tasks: [firstTask, secondTask].map((activityId) => ({
                  activityId,
                  requiredInPlan: true,
                })),
              },
            },
          });
          await tx.$executeRaw`UPDATE activity_rule_versions SET effective_business_date=${day}::date WHERE activity_id IN (${firstTask}::uuid,${secondTask}::uuid)`;
          await tx.$executeRaw`UPDATE plan_rule_versions SET effective_business_date=${day}::date WHERE plan_id=${planId}::uuid`;
          await tx.$executeRaw`INSERT INTO group_completion_rule_versions
        (id,group_id,version,enabled,timezone,task_ids,effective_business_date)
        VALUES (gen_random_uuid(),${groupId}::uuid,99,true,'Asia/Shanghai',ARRAY[${firstTask}::uuid],${day}::date)`;
          const facts = new CompletionFactService();
          expect(await facts.plan(tx, planId, memberId, day)).toMatchObject({
            required: true,
            completed: false,
            requiredTaskIds: [firstTask, secondTask],
          });
          expect(await facts.group(tx, groupId, memberId, day)).toMatchObject({
            required: true,
            requiredTaskIds: [firstTask],
          });
          expect(await facts.plan(tx, planId, memberId, '2026-12-16')).toMatchObject({
            required: false,
            requiredTaskIds: [],
          });
          expect(await facts.group(tx, groupId, memberId, '2026-12-16')).toBeNull();
          throw new Error('rollback historical fixture');
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow('rollback historical fixture');
  });

  it('rebuilds the same member-day facts idempotently', async () => {
    const calibration = new CompletionCalibrationService(client);
    const first = await calibration.rebuildGroup(groupId, today, tomorrow);
    const countBefore = await db.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM completion_facts WHERE scope_id IN
        (${firstTask}::uuid,${secondTask}::uuid,${planId}::uuid,${groupId}::uuid)`;
    const second = await calibration.rebuildGroup(groupId, today, tomorrow);
    const countAfter = await db.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM completion_facts WHERE scope_id IN
        (${firstTask}::uuid,${secondTask}::uuid,${planId}::uuid,${groupId}::uuid)`;
    expect(first.processedMemberDays).toBe(4);
    expect(second.processedMemberDays).toBe(4);
    expect(countAfter[0].count).toBe(countBefore[0].count);
  });

  it('projects group submission counts and repairs drift from source facts', async () => {
    const leaderboard = new CompletionLeaderboardService(client, stubAvatars);
    const query = {
      scopeType: CompletionLeaderboardScope.GROUP,
      metric: CompletionLeaderboardMetric.VALID_SUBMISSION_COUNT,
      periodType: CompletionLeaderboardPeriod.DAY,
      period: today,
      page: 1,
      pageSize: 20,
    };
    const before = await leaderboard.list(memberId, groupId, query);
    expect(before.items.find((item) => item.userId === memberId)?.value).toBe(2);
    expect(before.items.find((item) => item.userId === ownerId)?.value).toBe(0);
    await db.$executeRaw`UPDATE completion_leaderboard_daily SET leaderboard_submission_count=999 WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid AND user_id=${memberId}::uuid AND business_date=${today}::date`;
    await expect(
      new GroupCompletionStatisticsService(client).query(ownerId, groupId, {
        scopeType: GroupCompletionStatsScope.GROUP,
        periodType: GroupCompletionStatsPeriod.DAY,
        from: today,
        to: today,
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const calibration = new CompletionLeaderboardCalibrationService(client);
    expect(await calibration.drift(groupId, today, today)).toBeGreaterThan(0);
    const rebuilt = await calibration.rebuild(groupId, today, today);
    expect(rebuilt.driftAfter).toBe(0);
    const after = await leaderboard.list(memberId, groupId, query);
    expect(after.items.find((item) => item.userId === memberId)?.value).toBe(2);
    const submissions = await db.checkinSubmission.findMany({
      where: { id: { in: [firstEntry, secondEntry] } },
      select: { submittedAt: true },
    });
    expect(after.items.find((item) => item.userId === memberId)?.achievedAt).toBe(
      new Date(Math.max(...submissions.map((row) => row.submittedAt.getTime()))).toISOString(),
    );
    const streak = await leaderboard.list(memberId, groupId, {
      scopeType: CompletionLeaderboardScope.TASK,
      scopeId: firstTask,
      metric: CompletionLeaderboardMetric.CURRENT_STREAK,
      periodType: CompletionLeaderboardPeriod.ALL,
      page: 1,
      pageSize: 20,
    });
    expect(streak.items.find((item) => item.userId === memberId)?.value).toBe(1);
    expect(streak.items.find((item) => item.userId === ownerId)?.value).toBe(0);
    expect(streak.ruleVersions).toEqual([1]);
    const currentMonth = await leaderboard.list(memberId, groupId, {
      scopeType: CompletionLeaderboardScope.TASK,
      scopeId: firstTask,
      metric: CompletionLeaderboardMetric.CURRENT_STREAK,
      periodType: CompletionLeaderboardPeriod.MONTH,
      period: today.slice(0, 7),
      page: 1,
      pageSize: 20,
    });
    expect(currentMonth.items.find((item) => item.userId === memberId)?.value).toBe(1);
    const planMonth = await leaderboard.list(memberId, groupId, {
      scopeType: CompletionLeaderboardScope.PLAN,
      scopeId: planId,
      metric: CompletionLeaderboardMetric.VALID_SUBMISSION_COUNT,
      periodType: CompletionLeaderboardPeriod.MONTH,
      period: today.slice(0, 7),
      page: 1,
      pageSize: 20,
    });
    expect(planMonth.items.find((item) => item.userId === memberId)?.value).toBe(2);
    const versioned = await leaderboard.list(memberId, groupId, {
      scopeType: CompletionLeaderboardScope.TASK,
      scopeId: firstTask,
      metric: CompletionLeaderboardMetric.VALID_SUBMISSION_COUNT,
      periodType: CompletionLeaderboardPeriod.DAY,
      period: today,
      ruleVersion: 1,
      page: 1,
      pageSize: 20,
    });
    expect(versioned.requestedRuleVersion).toBe(1);
    expect(versioned.items.find((item) => item.userId === memberId)?.value).toBe(1);
  });

  it('aggregates task, plan and current category filters without exposing them to members', async () => {
    const statistics = new GroupCompletionStatisticsService(client);
    const task = await statistics.query(ownerId, groupId, {
      scopeType: GroupCompletionStatsScope.TASK,
      scopeId: firstTask,
      periodType: GroupCompletionStatsPeriod.DAY,
      from: today,
      to: today,
      memberId,
      page: 1,
      pageSize: 50,
    });
    expect(task.totals).toMatchObject({
      memberCount: 1,
      validSubmissionCount: 1,
      eligibleSubmissionCount: 1,
      requiredMemberDays: 1,
      completedMemberDays: 1,
    });
    const plan = await statistics.query(ownerId, groupId, {
      scopeType: GroupCompletionStatsScope.PLAN,
      scopeId: planId,
      periodType: GroupCompletionStatsPeriod.CUSTOM,
      from: today,
      to: tomorrow,
      memberId,
      page: 1,
      pageSize: 50,
    });
    expect(plan.items).toHaveLength(1);
    expect(plan.totals).toMatchObject({
      validSubmissionCount: 2,
      requiredMemberDays: 0,
      completedMemberDays: 0,
    });
    const memberRow = await db.groupMember.findUniqueOrThrow({
      where: { groupId_userId: { groupId, userId: memberId } },
    });
    await db.$executeRaw`INSERT INTO group_member_categories (id,group_id,name,created_by) VALUES (${categoryId}::uuid,${groupId}::uuid,'统计组',${ownerId}::uuid)`;
    await db.$executeRaw`INSERT INTO group_member_category_assignments (category_id,member_id,assigned_by) VALUES (${categoryId}::uuid,${memberRow.id}::uuid,${ownerId}::uuid)`;
    const grouped = await statistics.query(ownerId, groupId, {
      scopeType: GroupCompletionStatsScope.GROUP,
      periodType: GroupCompletionStatsPeriod.WEEK,
      from: today,
      to: tomorrow,
      categoryId,
      page: 1,
      pageSize: 50,
    });
    expect(grouped.memberCount).toBe(1);
    expect(grouped.totals.validSubmissionCount).toBe(2);
    await expect(
      statistics.query(memberId, groupId, {
        scopeType: GroupCompletionStatsScope.GROUP,
        periodType: GroupCompletionStatsPeriod.DAY,
        from: today,
        to: today,
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      statistics.query(ownerId, groupId, {
        scopeType: GroupCompletionStatsScope.TASK,
        scopeId: randomUUID(),
        periodType: GroupCompletionStatsPeriod.DAY,
        from: today,
        to: today,
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
