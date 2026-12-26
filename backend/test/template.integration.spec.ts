import { retainedPlan, removeRetainedPlans } from './helpers/retained-activity-fixture';
import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import {
  ActivityType,
  GroupJoinPolicy,
  GroupVisibility,
  PrismaClient,
  TemplateScope,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { TemplateService } from '../src/modules/template/template.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

jest.setTimeout(30_000);
describe('M2-BE-07 templates against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const safety = {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService;
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const policy = new ActivityRulePolicy();
  const activities = new ActivityService(
    client,
    new GroupActivityAccessService(client, groups),
    policy,
    audit,
    outbox,
    allowContentSafety,
  );
  const templates = new TemplateService(client, activities, policy, audit, outbox, safety);
  const users: string[] = [],
    groupIds: string[] = [],
    templateIds: string[] = [],
    activityIds: string[] = [];
  const categoryId = '00000000-0000-4000-8000-000000000103';
  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `template-${id}` } });
    return id;
  }
  beforeAll(() => db.$connect());
  afterAll(async () => {
    await removeRetainedPlans(db, groupIds);
    const ids = [...groupIds, ...templateIds, ...activityIds];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((x) => x.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    await db.activityTemplate.deleteMany({ where: { id: { in: templateIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('copies a personal template snapshot and increments usage exactly once under retries', async () => {
    const owner = await user(),
      outsider = await user();
    const body = {
      scope: TemplateScope.PERSONAL,
      categoryId,
      activityType: ActivityType.CHECKIN,
      name: '阅读模板',
      titleTemplate: '每日阅读',
      rules: { dailySubmissionLimit: 2 },
    };
    const row = await templates.create(owner, body, 'req_template_create', 'template-create-1');
    templateIds.push(row.id);
    const parallel = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        templates.create(
          owner,
          { ...body, name: '并发模板' },
          `req_parallel_${index}`,
          'template-parallel-1',
        ),
      ),
    );
    expect(new Set(parallel.map((x) => x.id)).size).toBe(1);
    templateIds.push(parallel[0].id);
    const official = await db.activityTemplate.create({
      data: {
        scope: TemplateScope.OFFICIAL,
        activityType: ActivityType.CHECKIN,
        categoryId,
        name: '官方阅读模板',
        titleTemplate: '官方阅读',
        ruleSnapshot: row.ruleSnapshot as object,
      },
    });
    templateIds.push(official.id);
    expect((await templates.get(outsider, official.id)).id).toBe(official.id);
    expect(
      (
        await templates.list(outsider, { page: 1, pageSize: 20, scope: TemplateScope.OFFICIAL })
      ).items.map((x) => x.id),
    ).toContain(official.id);
    await expect(
      templates.update(owner, official.id, { name: '改官方模板' }, 'req_official_edit'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(
      (await templates.create(owner, body, 'req_template_retry', 'template-create-1')).id,
    ).toBe(row.id);
    await expect(
      templates.create(
        owner,
        { ...body, name: '不同模板' },
        'req_template_conflict',
        'template-create-1',
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(templates.get(outsider, row.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(
      templates.create(
        outsider,
        { ...body, scope: TemplateScope.OFFICIAL },
        'req_official',
        'template-create-2',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const failingOutbox = {
      enqueue: () => Promise.reject(new Error('outbox unavailable')),
    } as unknown as OutboxService;
    const failingTemplates = new TemplateService(
      client,
      activities,
      policy,
      audit,
      failingOutbox,
      safety,
    );
    await expect(
      failingTemplates.createActivity(
        owner,
        row.id,
        { targetCheckinDays: 14 },
        'req_template_rollback',
        'template-use-fail',
      ),
    ).rejects.toThrow('outbox unavailable');
    expect(await db.activity.count({ where: { sourceTemplateId: row.id } })).toBe(0);
    expect(
      (await db.activityTemplate.findUniqueOrThrow({ where: { id: row.id } })).usageCount,
    ).toBe(0);
    const draft = await templates.createActivity(
      owner,
      row.id,
      { targetCheckinDays: 14 },
      'req_from_template',
      'template-use-1',
    );
    activityIds.push(draft.id);
    const retry = await templates.createActivity(
      owner,
      row.id,
      { targetCheckinDays: 14 },
      'req_from_template_retry',
      'template-use-1',
    );
    expect(retry.id).toBe(draft.id);
    expect(
      (await db.activityTemplate.findUniqueOrThrow({ where: { id: row.id } })).usageCount,
    ).toBe(1);
    const source = await db.activity.findUniqueOrThrow({ where: { id: draft.id } });
    expect(source.sourceTemplateId).toBe(row.id);
    expect(source.sourceTemplateVersion).toBe(1);
    const beforeRule = await db.activityRule.findUniqueOrThrow({ where: { activityId: draft.id } });
    await templates.update(
      owner,
      row.id,
      { rules: { dailySubmissionLimit: 3 } },
      'req_template_update',
    );
    const afterRule = await db.activityRule.findUniqueOrThrow({ where: { activityId: draft.id } });
    expect(afterRule.dailySubmissionLimit).toBe(beforeRule.dailySubmissionLimit);
    expect((await db.activityTemplate.findUniqueOrThrow({ where: { id: row.id } })).version).toBe(
      2,
    );
    expect((await templates.update(owner, row.id, {}, 'req_noop_update')).version).toBe(2);
    await expect(
      templates.createActivity(
        outsider,
        row.id,
        { targetCheckinDays: 14 },
        'req_outsider_use',
        'template-use-2',
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      templates.update(outsider, row.id, { name: '越权' }, 'req_outsider_update'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await templates.archive(owner, row.id, 'req_template_archive');
    expect(
      (await templates.list(owner, { page: 1, pageSize: 20 })).items.some((x) => x.id === row.id),
    ).toBe(false);
    await expect(
      templates.createActivity(
        owner,
        row.id,
        { targetCheckinDays: 14 },
        'req_archived_use',
        'template-use-3',
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('allows active group members to use a group template, but only managers edit it', async () => {
    const owner = await user(),
      member = await user(),
      outsider = await user();
    const group = await groups.create(
      owner,
      { name: '模板群组', visibility: GroupVisibility.PRIVATE, joinPolicy: GroupJoinPolicy.DIRECT },
      'req_template_group',
      `template-group-${randomUUID()}`,
    );
    groupIds.push(group.id);
    const planId = await retainedPlan(db, group.id, owner);
    await groups.joinViaInvite(db, member, group.id, 'req_template_member');
    const row = await templates.create(
      owner,
      {
        scope: TemplateScope.GROUP,
        groupId: group.id,
        categoryId,
        activityType: ActivityType.CHECKIN,
        name: '签到模板',
        titleTemplate: '每日签到',
      },
      'req_group_template',
      'group-template-1',
    );
    templateIds.push(row.id);
    expect((await templates.get(member, row.id)).id).toBe(row.id);
    await expect(templates.get(outsider, row.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(
      templates.update(member, row.id, { name: '成员改名' }, 'req_member_edit'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const personalDraft = await templates.createActivity(
      member,
      row.id,
      { targetCheckinDays: 7 },
      'req_member_use',
      'group-template-use-1',
    );
    activityIds.push(personalDraft.id);
    expect(personalDraft.groupId).toBeNull();
    await expect(
      templates.createActivity(
        member,
        row.id,
        { groupId: group.id, planId, targetCheckinDays: 7 },
        'req_member_group_use',
        'group-template-use-2',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const groupDraft = await templates.createActivity(
      owner,
      row.id,
      { groupId: group.id, planId, targetCheckinDays: 7 },
      'req_owner_use',
      'group-template-use-3',
    );
    activityIds.push(groupDraft.id);
    expect(groupDraft.groupId).toBe(group.id);
    expect(groupDraft.planId).toBe(planId);
    expect(
      (
        await templates.createActivity(
          owner,
          row.id,
          { groupId: group.id, planId, targetCheckinDays: 7 },
          'req_owner_replay',
          'group-template-use-3',
        )
      ).id,
    ).toBe(groupDraft.id);
    await expect(
      templates.createActivity(
        owner,
        row.id,
        { groupId: group.id, planId: randomUUID(), targetCheckinDays: 7 },
        'req_other_plan_same_key',
        'group-template-use-3',
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await db.groupMember.update({
      where: { groupId_userId: { groupId: group.id, userId: member } },
      data: { status: 'DISABLED' },
    });
    await expect(templates.get(member, row.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(
      templates.createActivity(
        member,
        row.id,
        { targetCheckinDays: 7 },
        'req_disabled_use',
        'group-template-use-4',
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });
});
