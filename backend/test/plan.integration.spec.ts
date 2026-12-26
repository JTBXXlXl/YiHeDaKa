import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';
import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import {
  ActivityType,
  GroupJoinPolicy,
  GroupVisibility,
  PlanStatus,
  PrismaClient,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { PlanService } from '../src/modules/plan/plan.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M12-BE-03 plans against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const groupAccess = new GroupActivityAccessService(client, groups);
  const lifecycle = new ActivityGroupLifecycleService(audit, outbox);
  const safety = { assertTextAllowed: () => Promise.resolve() } as unknown as ContentSafetyService;
  const management = new GroupManagementService(client, groups, audit, outbox, lifecycle, safety);
  const activities = new ActivityService(
    client,
    groupAccess,
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const plans = new PlanService(client, audit, outbox, safety);
  const users: string[] = [];
  const groupIds: string[] = [];
  const activityIds: string[] = [];
  const planIds: string[] = [];
  const submissionIds: string[] = [];
  const startDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `plan-${id}` } });
    return id;
  }
  async function group(owner: string) {
    const created = await groups.create(
      owner,
      {
        name: '计划圈',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req_${randomUUID()}`,
      `plan-group-${randomUUID()}`,
    );
    groupIds.push(created.id);
    return created.id;
  }
  async function plan(owner: string, groupId: string, name: string) {
    const created = await plans.create(
      owner,
      groupId,
      { name, startDate, endDate },
      `req_${randomUUID()}`,
      `plan-${randomUUID()}`,
    );
    planIds.push(created.id);
    return created.id;
  }
  async function activity(
    owner: string,
    groupId: string,
    type: ActivityType = ActivityType.CHECKIN,
    planId?: string,
  ) {
    // Historical unbound/signin rows are imported fixtures, never created via the product API.
    if (!planId) {
      const row = await db.activity.create({
        data: {
          ownerId: owner,
          groupId,
          type,
          title: '历史待绑定任务',
          startAt: new Date(),
          endAt: new Date(Date.now() + 7 * 86400000),
          rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
          members: { create: { userId: owner, role: 'OWNER' } },
        },
      });
      activityIds.push(row.id);
      return row.id;
    }
    const created = await activities.create(
      owner,
      { type, title: '计划任务', groupId, planId, targetCheckinDays: 7 },
      `req_${randomUUID()}`,
      `plan-task-${randomUUID()}`,
    );
    activityIds.push(created.id);
    return created.id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    const ids = [...groupIds, ...activityIds, ...planIds];
    const events = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((row) => row.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: events } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.planTaskChange.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.checkinSubmission.deleteMany({ where: { id: { in: submissionIds } } });
    // Live Outbox Worker may write activity projections while the suite runs.
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: users } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: users } } });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    await db.planRuleVersion.deleteMany({ where: { planId: { in: planIds } } });
    await db.plan.deleteMany({ where: { id: { in: planIds } } });
    await db.groupManagementLog.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('migrates historical independent tasks and enforces plan visibility, binding and history', async () => {
    const owner = await user();
    const admin = await user();
    const member = await user();
    const outsider = await user();
    const groupId = await group(owner);
    const otherGroupId = await group(owner);
    await groups.apply(admin, groupId, `req_${randomUUID()}`);
    await groups.apply(member, groupId, `req_${randomUUID()}`);
    await management.setAdmin(owner, groupId, admin, true, `req_${randomUUID()}`);
    const first = await plan(owner, groupId, '阅读计划');
    const second = await plan(owner, groupId, '运动计划');
    const adminPlan = await plan(admin, groupId, '管理员计划');
    expect((await plans.list(member, groupId, { page: 1, pageSize: 20 })).total).toBe(0);
    expect((await plans.list(owner, groupId, { page: 1, pageSize: 20 })).total).toBe(3);
    expect((await plans.list(admin, groupId, { page: 1, pageSize: 20 })).total).toBe(1);
    await expect(plans.get(member, first)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(plans.get(outsider, first)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    const independent = await activity(owner, groupId);
    const inPlan = await activity(owner, groupId, ActivityType.CHECKIN, first);
    const legacyRequired = await activities.create(
      owner,
      {
        type: ActivityType.CHECKIN,
        title: '旧客户端必做参数',
        groupId,
        planId: first,
        requiredInPlan: true,
        targetCheckinDays: 7,
      },
      `req_${randomUUID()}`,
      `plan-task-${randomUUID()}`,
    );
    activityIds.push(legacyRequired.id);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: legacyRequired.id } })).requiredInPlan,
    ).toBe(false);
    expect((await activities.get(owner, legacyRequired.id)).requiredInPlan).toBe(false);
    expect((await db.activity.findUniqueOrThrow({ where: { id: independent } })).planId).toBeNull();
    expect((await db.activity.findUniqueOrThrow({ where: { id: inPlan } })).requiredInPlan).toBe(
      false,
    );
    await plans.bind(owner, first, inPlan, true, `req_${randomUUID()}`, true);
    expect((await db.activity.findUniqueOrThrow({ where: { id: inPlan } })).requiredInPlan).toBe(
      false,
    );
    await db.activity.update({ where: { id: inPlan }, data: { requiredInPlan: true } });
    expect(
      (await plans.get(owner, first)).tasks?.find((task) => task.id === inPlan)?.requiredInPlan,
    ).toBe(false);
    await plans.transition(owner, first, PlanStatus.PUBLISHED, `req_${randomUUID()}`);
    await expect(
      plans.update(
        owner,
        first,
        { startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10) },
        `req_${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await plans.list(member, groupId, { page: 1, pageSize: 20 })).total).toBe(1);
    await plans.bind(owner, first, independent, false, `req_${randomUUID()}`);
    expect((await db.plan.findUniqueOrThrow({ where: { id: first } })).ruleVersion).toBe(2);
    const initialSnapshot = await db.planRuleVersion.findUniqueOrThrow({
      where: { planId_version: { planId: first, version: 1 } },
    });
    const changedSnapshot = await db.planRuleVersion.findUniqueOrThrow({
      where: { planId_version: { planId: first, version: 2 } },
    });
    expect(
      (initialSnapshot.snapshot as { tasks: Array<{ activityId: string }> }).tasks.map(
        (task) => task.activityId,
      ),
    ).not.toContain(independent);
    expect(
      (changedSnapshot.snapshot as { tasks: Array<{ activityId: string }> }).tasks.map(
        (task) => task.activityId,
      ),
    ).toContain(independent);
    await expect(
      plans.bind(owner, second, independent, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await plans.unbind(owner, first, independent, `req_${randomUUID()}`);
    expect((await db.plan.findUniqueOrThrow({ where: { id: first } })).ruleVersion).toBe(3);
    await plans.unbind(owner, first, independent, `req_${randomUUID()}`);
    await plans.bind(owner, second, independent, true, `req_${randomUUID()}`);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: independent } })).requiredInPlan,
    ).toBe(false);
    expect(await db.planTaskChange.count({ where: { activityId: independent } })).toBe(3);
    const late = await plans.create(
      owner,
      groupId,
      {
        name: '未来计划',
        startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
      },
      `req_${randomUUID()}`,
      `plan-${randomUUID()}`,
    );
    planIds.push(late.id);
    await expect(
      plans.bind(owner, late.id, independent, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const earlyTask = await activity(owner, groupId);
    await expect(
      plans.bind(owner, late.id, earlyTask, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const other = await activity(owner, otherGroupId);
    await expect(
      plans.bind(owner, first, other, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const signin = await activity(owner, groupId, ActivityType.SIGNIN);
    await expect(
      plans.bind(owner, first, signin, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      plans.bind(admin, first, inPlan, false, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      plans.bind(member, adminPlan, independent, true, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('makes create and lifecycle retries idempotent and ends published plans on dissolve', async () => {
    const owner = await user();
    const groupId = await group(owner);
    const key = `plan-${randomUUID()}`;
    const body = { name: '晨读计划', startDate, endDate };
    const created = await plans.create(owner, groupId, body, `req_${randomUUID()}`, key);
    planIds.push(created.id);
    expect((await plans.create(owner, groupId, body, `req_${randomUUID()}`, key)).id).toBe(
      created.id,
    );
    await expect(
      plans.create(owner, groupId, { ...body, name: '不同计划' }, `req_${randomUUID()}`, key),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await plans.transition(owner, created.id, PlanStatus.PUBLISHED, `req_${randomUUID()}`);
    await plans.transition(owner, created.id, PlanStatus.PUBLISHED, `req_${randomUUID()}`);
    const beforeVersion = await db.planRuleVersion.findUniqueOrThrow({
      where: { planId_version: { planId: created.id, version: 1 } },
    });
    expect(
      (await plans.update(owner, created.id, { startDate: endDate }, `req_${randomUUID()}`))
        .ruleVersion,
    ).toBe(2);
    const afterVersion = await db.planRuleVersion.findUniqueOrThrow({
      where: { planId_version: { planId: created.id, version: 2 } },
    });
    expect((beforeVersion.snapshot as { startDate: string }).startDate).toBe(startDate);
    expect((afterVersion.snapshot as { startDate: string }).startDate).toBe(endDate);
    await management.dissolve(owner, groupId, true, `req_${randomUUID()}`);
    expect((await db.plan.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      PlanStatus.ENDED,
    );
    await expect(plans.get(owner, created.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('allows only one winner when two plans bind the same activity concurrently (B3-18)', async () => {
    const owner = await user();
    const groupId = await group(owner);
    const first = await plan(owner, groupId, '并发计划甲');
    const second = await plan(owner, groupId, '并发计划乙');
    const task = await activity(owner, groupId);
    const results = await Promise.allSettled([
      plans.bind(owner, first, task, false, `req_${randomUUID()}`),
      plans.bind(owner, second, task, false, `req_${randomUUID()}`),
    ]);
    const fulfilled = results.filter((row) => row.status === 'fulfilled');
    const rejected = results.filter((row) => row.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'CONFLICT' });
    const boundPlanId = (await db.activity.findUniqueOrThrow({ where: { id: task } })).planId;
    expect([first, second]).toContain(boundPlanId);
    expect(
      await db.planTaskChange.count({ where: { activityId: task, toPlanId: boundPlanId } }),
    ).toBe(1);
  });

  it('versions target days after publication without changing prior snapshots', async () => {
    const owner = await user();
    const groupId = await group(owner);
    const created = await activities.create(
      owner,
      {
        type: ActivityType.CHECKIN,
        title: '目标打卡',
        groupId,
        planId: await plan(owner, groupId, '目标打卡计划'),
        targetCheckinDays: 10,
      },
      `req_${randomUUID()}`,
      `target-${randomUUID()}`,
    );
    activityIds.push(created.id);
    expect(created.ruleVersion).toBe(1);
    expect(created.endAt).toBeTruthy();
    expect(created.targetCheckinDays).toBe(10);
    expect(
      (await activities.update(owner, created.id, { targetCheckinDays: 12 }, `req_${randomUUID()}`))
        .ruleVersion,
    ).toBe(1);
    await expect(
      activities.update(owner, created.id, { targetCheckinDays: 367 }, `req_${randomUUID()}`),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      activities.update(
        owner,
        created.id,
        { targetCheckinDays: null as unknown as number },
        `req_${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const extended = await activities.update(
      owner,
      created.id,
      { targetCheckinDays: 60 },
      `req_${randomUUID()}`,
    );
    expect(extended.targetCheckinDays).toBe(60);
    expect(extended.endAt!.getTime()).toBeGreaterThan(created.endAt!.getTime());
    await activities.publish(owner, created.id, `req_${randomUUID()}`);
    const updated = await activities.update(
      owner,
      created.id,
      { targetCheckinDays: 20 },
      `req_${randomUUID()}`,
    );
    expect(updated.ruleVersion).toBe(2);
    expect(updated.targetCheckinDays).toBe(20);
    expect(
      (await activities.update(owner, created.id, { title: '新目标打卡' }, `req_${randomUUID()}`))
        .ruleVersion,
    ).toBe(2);
    const versions = await db.activityRuleVersion.findMany({
      where: { activityId: created.id },
      orderBy: { version: 'asc' },
    });
    expect(
      versions.map((row) => (row.snapshot as { targetCheckinDays: number }).targetCheckinDays),
    ).toEqual([60, 20]);
    expect(versions[1].effectiveAt.getTime()).toBeGreaterThanOrEqual(
      versions[0].effectiveAt.getTime(),
    );
    const yesterday = new Date(Date.now() - 86400000);
    await db.activity.update({ where: { id: created.id }, data: { startAt: yesterday } });
    const firstSubmission = await db.checkinSubmission.create({
      data: {
        activityId: created.id,
        userId: owner,
        targetDate: new Date(activityBusinessDay(yesterday, 'Asia/Shanghai')),
        submittedAt: new Date(),
        idempotencyKey: `target-${randomUUID()}`,
        requestHash: '0'.repeat(64),
      },
    });
    const secondSubmission = await db.checkinSubmission.create({
      data: {
        activityId: created.id,
        userId: owner,
        targetDate: new Date(activityBusinessDay(new Date(), 'Asia/Shanghai')),
        submittedAt: new Date(),
        idempotencyKey: `target-${randomUUID()}`,
        requestHash: '0'.repeat(64),
      },
    });
    submissionIds.push(firstSubmission.id, secondSubmission.id);
    expect((await activities.get(owner, created.id)).targetCheckinCompletedDays).toBe(2);
  });
});
