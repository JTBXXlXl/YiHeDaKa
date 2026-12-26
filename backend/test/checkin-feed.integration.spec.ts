import { retainedPlan, removeRetainedPlans } from './helpers/retained-activity-fixture';
import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { FileService } from '../src/modules/file/file.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M13-BE-02 group task feed and direct submission', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const submit = new CheckinService(
    client,
    { assertBindable: jest.fn() } as unknown as FileService,
    new AuditService(client),
    new OutboxService(client),
    allowContentSafety,
  );
  const feed = new CheckinFeedService(client, {
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter);
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const pendingId = randomUUID();
  const groupId = randomUUID();
  const activityId = randomUUID();
  const entries: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberId, pendingId].map((id) => ({ id, openid: `feed-${id}` })),
    });
    await db.group.create({
      data: {
        id: groupId,
        ownerId,
        name: '动态测试圈',
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: memberId, role: 'MEMBER', status: 'ACTIVE' },
            { userId: pendingId, role: 'MEMBER', status: 'DISABLED' },
          ],
        },
      },
    });
    await db.activity.create({
      data: {
        id: activityId,
        groupId,
        planId: await retainedPlan(db, groupId, ownerId),
        requiredInPlan: false,
        ownerId,
        type: 'CHECKIN',
        title: '动态测试任务',
        startAt: new Date(Date.now() - 86400000),
        status: 'PUBLISHED',
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 10,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 0 },
              file: { enabled: false, required: false, maxCount: 0 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    await removeRetainedPlans(db, [groupId]);
    const versions = await db.checkinSubmissionVersion.findMany({
      where: { submissionId: { in: entries } },
      select: { id: true },
    });
    await db.checkinSubmissionVersion.deleteMany({
      where: { id: { in: versions.map((v) => v.id) } },
    });
    await db.checkinSubmission.deleteMany({ where: { activityId } });
    await db.completionFact.deleteMany({ where: { scopeId: activityId } });
    await db.$executeRaw`DELETE FROM completion_leaderboard_daily WHERE scope_id=${activityId}::uuid`;
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: entries } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((e) => e.id) } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, memberId, pendingId] } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    // Live stats worker may rewrite projections; delete immediately before activity rows.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await db.userActivityDailyStat.deleteMany({ where: { activityId } });
      await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
      await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
      try {
        await db.activity.delete({ where: { id: activityId } });
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    await db.userGroupWeeklyStat.deleteMany({ where: { groupId } });
    await db.userGroupMonthlyStat.deleteMany({ where: { groupId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    const userIds = [ownerId, memberId, pendingId];
    await db.userGlobalStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.globalLeaderboardParticipation.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it('auto-joins the first valid submitter and enforces group visibility', async () => {
    await expect(
      submit.create(
        { activityId, title: '禁用成员', text: '内容' },
        pendingId,
        `feed-${randomUUID()}`,
        'req-pending',
      ),
    ).rejects.toMatchObject({ status: 404 });
    const first = await submit.create(
      { activityId, title: '第一天', text: '第一篇内容' },
      memberId,
      `feed-${randomUUID()}`,
      'req-first',
    );
    entries.push(first.id);
    const facts = await db.$queryRaw<
      Array<{ required: boolean; completed: boolean; validSubmissionCount: number }>
    >`
      SELECT required,completed,valid_submission_count AS "validSubmissionCount"
      FROM completion_facts WHERE scope_type='TASK' AND scope_id=${activityId}::uuid
        AND user_id=${memberId}::uuid AND business_date=${first.targetDate}::date`;
    expect(facts[0]).toMatchObject({ required: true, completed: true, validSubmissionCount: 1 });
    expect(
      await db.activityMember.count({ where: { activityId, userId: memberId, status: 'ACTIVE' } }),
    ).toBe(1);
    const second = await submit.create(
      { activityId, title: '第二篇', text: '第二篇内容' },
      memberId,
      `feed-${randomUUID()}`,
      'req-second',
    );
    entries.push(second.id);
    expect(await db.activityMember.count({ where: { activityId, userId: memberId } })).toBe(1);

    const query = { page: 1, pageSize: 20 };
    expect((await feed.list(activityId, ownerId, query, false)).total).toBe(2);
    expect(
      (await feed.list(activityId, memberId, query, true)).items.map((item) => item.title),
    ).toEqual(['第二篇', '第一天']);
    const firstPage = await feed.list(activityId, memberId, { page: 1, pageSize: 1 }, false);
    const nextPage = await feed.list(activityId, memberId, { page: 2, pageSize: 1 }, false);
    expect(firstPage.items.map((item) => item.id)).toEqual([second.id]);
    expect(nextPage.items.map((item) => item.id)).toEqual([first.id]);
    expect(firstPage.total).toBe(2);
    await expect(feed.list(activityId, pendingId, query, false)).rejects.toMatchObject({
      status: 404,
    });

    const owner = await submit.create(
      { activityId, title: '圈主记录', text: '圈主内容' },
      ownerId,
      `feed-${randomUUID()}`,
      'req-owner',
    );
    entries.push(owner.id);
    expect((await feed.list(activityId, memberId, query, false)).total).toBe(3);
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    expect((await feed.list(activityId, memberId, query, false)).total).toBe(3);
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: ownerId } },
      data: { status: 'LEFT', leftAt: new Date() },
    });
    expect((await feed.list(activityId, memberId, query, false)).total).toBe(2);
  });
});
