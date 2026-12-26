import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import {
  ActivityStatus,
  CheckinSessionStatus,
  GroupJoinPolicy,
  GroupVisibility,
  PrismaClient,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { GroupService } from '../src/modules/group/group.service';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { activityBusinessDay } from '../src/modules/makeup/makeup-date.policy';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { allowContentSafety } from './content-safety.stub';

/**
 * Dissolve cascade (V-06 / B2-19/20): PUBLISHED → ENDED; OPEN sessions → CLOSED;
 * PENDING/APPROVED makeup → EXPIRED (sign-in/makeup product surfaces closed).
 */
describe('group dissolve cascade with in-flight signin/makeup', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const lifecycle = new ActivityGroupLifecycleService(audit, outbox);
  const safety = { assertTextAllowed: () => Promise.resolve() } as unknown as ContentSafetyService;
  const management = new GroupManagementService(client, groups, audit, outbox, lifecycle, safety);
  const makeup = new MakeupService(client, audit, outbox, safety);

  const ownerId = randomUUID();
  const memberId = randomUUID();
  let groupId = '';
  let checkinActivityId = '';
  let signinActivityId = '';
  let sessionId = '';
  let makeupRequestId = '';

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `dissolve-o-${ownerId}` },
        { id: memberId, openid: `dissolve-m-${memberId}` },
      ],
    });
    const group = await groups.create(
      ownerId,
      {
        name: '解散交织验收圈',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req_create_${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupId = group.id;
    await groups.apply(memberId, groupId, `req_join_${randomUUID()}`);

    checkinActivityId = randomUUID();
    signinActivityId = randomUUID();
    const startAt = new Date(Date.now() - 5 * 86_400_000);
    const endAt = new Date(Date.now() + 5 * 86_400_000);
    await db.activity.create({
      data: {
        id: checkinActivityId,
        ownerId,
        groupId,
        type: 'CHECKIN',
        title: '解散前打卡任务',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt,
        endAt,
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: false, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: memberId, status: 'ACTIVE' },
          ],
        },
      },
    });
    await db.activity.create({
      data: {
        id: signinActivityId,
        ownerId,
        groupId,
        type: 'SIGNIN',
        title: '解散前签到任务',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        startAt,
        endAt,
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: { minimumContentTypes: 0 },
          },
        },
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: memberId, status: 'ACTIVE' },
          ],
        },
      },
    });

    sessionId = randomUUID();
    await db.checkinSession.create({
      data: {
        id: sessionId,
        activityId: signinActivityId,
        createdBy: ownerId,
        title: '进行中场次',
        status: CheckinSessionStatus.OPEN,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
        creationKey: `session-${randomUUID()}`,
        creationHash: 'c'.repeat(64),
      },
    });

    await makeup.upsertRule(
      checkinActivityId,
      ownerId,
      {
        enabled: true,
        requestWindowDays: 14,
        monthlyQuota: null,
        activityQuota: null,
        requiresApproval: true,
        restoreStreak: false,
        countForLeaderboard: false,
      },
      'dissolve-makeup-rule',
    );
    const targetDate = activityBusinessDay(new Date(Date.now() - 86_400_000), 'Asia/Shanghai');
    const applied = await makeup.request(
      checkinActivityId,
      memberId,
      { targetDate, reason: '解散前待审' },
      `dissolve-mk-${randomUUID()}`,
      'dissolve-mk-apply',
    );
    makeupRequestId = applied.id;
    expect(applied.status).toBe('PENDING');
  });

  afterAll(async () => {
    const activityIds = [checkinActivityId, signinActivityId].filter(Boolean);
    const aggregateIds = [groupId, ...activityIds, sessionId, makeupRequestId].filter(Boolean);
    if (aggregateIds.length) {
      const eventIds = (
        await db.outboxEvent.findMany({
          where: { aggregateId: { in: aggregateIds } },
          select: { id: true },
        })
      ).map((x) => x.id);
      if (eventIds.length) {
        await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
        await db.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
      }
    }
    await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, memberId] } } });
    if (aggregateIds.length) {
      await db.auditLog.deleteMany({ where: { targetId: { in: aggregateIds } } });
    }
    if (groupId) {
      await db.groupManagementLog.deleteMany({ where: { groupId } });
      await db.groupApplication.deleteMany({ where: { groupId } });
      await db.groupMember.deleteMany({ where: { groupId } });
    }
    if (checkinActivityId) {
      await db.makeupRecord.deleteMany({ where: { request: { activityId: checkinActivityId } } });
      await db.makeupRequest.deleteMany({ where: { activityId: checkinActivityId } });
      await db.makeupRule.deleteMany({ where: { activityId: checkinActivityId } });
    }
    if (sessionId) {
      await db.signinRecord.deleteMany({ where: { sessionId } });
      await db.checkinSession.deleteMany({ where: { id: sessionId } });
    }
    if (activityIds.length) {
      await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
      await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
      await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    }
    if (groupId) await db.group.deleteMany({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('ends published activities and expires OPEN sessions plus PENDING makeup (B2-19/20 V-06)', async () => {
    const result = await management.dissolve(ownerId, groupId, true, `req_dissolve_${randomUUID()}`);
    expect(result.groupStatus).toBe('DISSOLVED');

    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: checkinActivityId } })).status,
    ).toBe(ActivityStatus.ENDED);
    expect(
      (await db.activity.findUniqueOrThrow({ where: { id: signinActivityId } })).status,
    ).toBe(ActivityStatus.ENDED);

    expect(
      (await db.checkinSession.findUniqueOrThrow({ where: { id: sessionId } })).status,
    ).toBe(CheckinSessionStatus.CLOSED);

    expect(
      (await db.makeupRequest.findUniqueOrThrow({ where: { id: makeupRequestId } })).status,
    ).toBe('EXPIRED');

    expect(
      await db.outboxEvent.count({
        where: {
          aggregateId: { in: [checkinActivityId, signinActivityId] },
          eventType: 'Activity.Ended',
        },
      }),
    ).toBe(2);
  });
});
