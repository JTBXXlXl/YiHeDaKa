import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, GroupJoinPolicy, GroupVisibility, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { FileService } from '../src/modules/file/file.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { GroupService } from '../src/modules/group/group.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { allowContentSafety } from './content-safety.stub';

/**
 * B9-15：解散与打卡提交并发（本期仅打卡，不含签到）。
 * 期望：最终不可在已解散圈对已 ENDED 任务成功提交；无半写脏数据。
 */
describe('group dissolve concurrent with checkin submit', () => {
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
  const checkins = new CheckinService(
    client,
    { assertBindable: jest.fn() } as unknown as FileService,
    audit,
    outbox,
    allowContentSafety,
  );

  const ownerId = randomUUID();
  const memberId = randomUUID();
  let groupId = '';
  let activityId = '';

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `dchk-o-${ownerId}` },
        { id: memberId, openid: `dchk-m-${memberId}` },
      ],
    });
    const group = await groups.create(
      ownerId,
      {
        name: '解散打卡并发圈',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req_create_${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupId = group.id;
    await groups.apply(memberId, groupId, `req_join_${randomUUID()}`);

    activityId = randomUUID();
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        groupId,
        type: 'CHECKIN',
        title: '并发打卡任务',
        status: 'PUBLISHED',
        timezone: 'Asia/Shanghai',
        openToMembers: true,
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() + 7 * 86_400_000),
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 5,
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
  });

  afterAll(async () => {
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true },
    });
    const aggregateIds = [groupId, activityId, ...submissions.map((s) => s.id)].filter(Boolean);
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
      await db.auditLog.deleteMany({ where: { targetId: { in: aggregateIds } } });
    }
    await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, memberId] } } });
    if (groupId) {
      await db.groupManagementLog.deleteMany({ where: { groupId } });
      await db.groupApplication.deleteMany({ where: { groupId } });
      await db.groupMember.deleteMany({ where: { groupId } });
    }
    if (activityId) {
      await db.checkinSubmissionVersion.deleteMany({
        where: { submission: { activityId } },
      });
      await db.checkinSubmission.deleteMany({ where: { activityId } });
      await db.userActivityDailyStat.deleteMany({ where: { activityId } });
      await db.activityMember.deleteMany({ where: { activityId } });
      await db.activityRule.deleteMany({ where: { activityId } });
      await db.activity.deleteMany({ where: { id: activityId } });
    }
    if (groupId) await db.group.deleteMany({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  });

  it('ends activity on dissolve and rejects later checkin; concurrent race stays consistent', async () => {
    const key = `dissolve-chk-${randomUUID()}`;
    const [dissolveResult, checkinResult] = await Promise.allSettled([
      management.dissolve(ownerId, groupId, true, `req_dissolve_${randomUUID()}`),
      checkins.create(
        { activityId, title: '并发提交', text: '解散窗口提交' },
        memberId,
        key,
        `req_chk_${randomUUID()}`,
      ),
    ]);

    expect(dissolveResult.status).toBe('fulfilled');
    if (dissolveResult.status === 'fulfilled') {
      expect(dissolveResult.value.groupStatus).toBe('DISSOLVED');
    }

    const activity = await db.activity.findUniqueOrThrow({ where: { id: activityId } });
    expect(activity.status).toBe(ActivityStatus.ENDED);

    if (checkinResult.status === 'fulfilled') {
      // Race won by checkin before end; retry same key must be idempotent, new key must fail.
      const replay = await checkins.create(
        { activityId, title: '并发提交', text: '解散窗口提交' },
        memberId,
        key,
        `req_chk_replay_${randomUUID()}`,
      );
      expect(replay.id).toBe(checkinResult.value.id);
    } else {
      expect(checkinResult.reason).toHaveProperty('status', expect.any(Number));
      expect([404, 409]).toContain((checkinResult.reason as { status: number }).status);
    }

    await expect(
      checkins.create(
        { activityId, title: '解散后', text: '不应成功' },
        memberId,
        `after-${randomUUID()}`,
        `req_after_${randomUUID()}`,
      ),
    ).rejects.toHaveProperty('status', expect.any(Number));

    const valid = await db.checkinSubmission.count({
      where: { activityId, status: 'VALID' },
    });
    expect(valid).toBeLessThanOrEqual(1);
  });
});
