import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { StatisticsQueryService } from '../src/modules/statistics/statistics-query.service';
import { CalendarDayStatus } from '../src/modules/statistics/statistics-query.dto';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('B7-27 targetCheckinCompletedDays aligns with calendar completed days', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const activities = new ActivityService(
    client,
    new GroupActivityAccessService(client, groups),
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const queries = new StatisticsQueryService(client);
  const ownerId = randomUUID();
  const activityId = randomUUID();
  const submissionIds: string[] = [];
  const days = ['2026-03-10', '2026-03-12'] as const;

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: ownerId, openid: `progress-cal-${ownerId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '目标天数对齐',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-03-01T00:00:00.000Z'),
        startAt: new Date('2026-03-01T00:00:00.000Z'),
        endAt: new Date('2026-04-01T00:00:00.000Z'),
        timezone: 'Asia/Shanghai',
        targetCheckinDays: 30,
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-03-01T00:00:00.000Z'),
          },
        },
      },
    });
    for (const day of days) {
      const submission = await db.checkinSubmission.create({
        data: {
          activityId,
          userId: ownerId,
          targetDate: new Date(`${day}T00:00:00.000Z`),
          submittedAt: new Date(`${day}T04:00:00.000Z`),
          status: 'VALID',
          idempotencyKey: `progress-cal-${day}-${randomUUID()}`,
          requestHash: '0'.repeat(64),
        },
      });
      submissionIds.push(submission.id);
      await db.userActivityDailyStat.create({
        data: {
          activityId,
          userId: ownerId,
          statDate: new Date(`${day}T00:00:00.000Z`),
          required: true,
          completed: true,
          validSubmissionCount: 1,
          currentStreak: 1,
        },
      });
    }
    // Same calendar day, second VALID submission must not inflate completed-day count.
    const duplicate = await db.checkinSubmission.create({
      data: {
        activityId,
        userId: ownerId,
        targetDate: new Date(`${days[0]}T00:00:00.000Z`),
        submittedAt: new Date(`${days[0]}T08:00:00.000Z`),
        status: 'VALID',
        idempotencyKey: `progress-cal-dup-${randomUUID()}`,
        requestHash: '1'.repeat(64),
      },
    });
    submissionIds.push(duplicate.id);
    await db.userActivityDailyStat.update({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: ownerId,
          statDate: new Date(`${days[0]}T00:00:00.000Z`),
        },
      },
      data: { validSubmissionCount: 2 },
    });
  });

  afterAll(async () => {
    await db.checkinSubmission.deleteMany({ where: { id: { in: submissionIds } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.delete({ where: { id: ownerId } });
    await db.$disconnect();
  });

  it('matches activity detail progress with calendar COMPLETED day count', async () => {
    const detail = await activities.get(ownerId, activityId);
    expect(detail.targetCheckinDays).toBe(30);
    expect(detail.targetCheckinCompletedDays).toBe(2);

    const month = await queries.month(ownerId, { year: 2026, month: 3, activityId });
    const completedDates = month.days
      .filter((day) => day.status === CalendarDayStatus.COMPLETED)
      .map((day) => day.date);
    expect(completedDates).toEqual([...days]);
    expect(month.summary.completedDays).toBe(detail.targetCheckinCompletedDays);
    expect(month.days.find((day) => day.date === days[0])?.submissionCount).toBe(2);
  });
});
