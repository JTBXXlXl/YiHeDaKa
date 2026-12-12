import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ActivityType, GroupJoinPolicy, GroupVisibility, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { SigninService } from '../src/modules/checkin/signin.service';
import { FileService } from '../src/modules/file/file.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

jest.setTimeout(30_000);

describe('M16-BE-01 openToMembers participation gate', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const access = new GroupActivityAccessService(client, groups);
  const activities = new ActivityService(
    client,
    access,
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const files = { assertBindable: jest.fn() } as unknown as FileService;
  const checkins = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const signins = new SigninService(client, audit, outbox, {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
  const makeups = new MakeupService(client, audit, outbox, {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);

  const ownerId = randomUUID();
  const memberId = randomUUID();
  const outsiderId = randomUUID();
  let groupId = '';
  let openActivityId = '';
  let closedActivityId = '';
  let personalActivityId = '';
  let signinOpenId = '';
  let signinClosedId = '';

  const checkinRules = {
    frequencyType: 'DAILY' as const,
    dailySubmissionLimit: 10,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 500 },
      minimumContentTypes: 1,
    },
  };
  const signinRules = {
    frequencyType: 'DAILY' as const,
    contentRule: { minimumContentTypes: 0 },
  };
  const startAt = new Date(Date.now() - 86_400_000).toISOString();
  const sessionBody = () => ({
    title: '签到场',
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 600_000).toISOString(),
  });

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberId, outsiderId].map((id) => ({ id, openid: `m16-${id}` })),
    });
    const group = await groups.create(
      ownerId,
      {
        name: 'M16 参与圈',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req-group-${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupId = group.id;
    await db.groupMember.create({
      data: {
        groupId,
        userId: memberId,
        role: 'MEMBER',
        status: 'ACTIVE',
        joinedAt: new Date(Date.now() - 86_400_000),
      },
    });

    const open = await activities.create(
      ownerId,
      {
        type: ActivityType.CHECKIN,
        title: '全员可参与',
        groupId,
        openToMembers: true,
        startAt,
        rules: checkinRules,
      },
      `req-open-${randomUUID()}`,
      `open-${randomUUID()}`,
    );
    openActivityId = open.id;
    await activities.publish(ownerId, openActivityId, 'req-pub-open');

    const closed = await activities.create(
      ownerId,
      {
        type: ActivityType.CHECKIN,
        title: '仅邀请',
        groupId,
        openToMembers: false,
        startAt,
        rules: checkinRules,
      },
      `req-closed-${randomUUID()}`,
      `closed-${randomUUID()}`,
    );
    closedActivityId = closed.id;
    await activities.publish(ownerId, closedActivityId, 'req-pub-closed');

    const personal = await activities.create(
      ownerId,
      {
        type: ActivityType.CHECKIN,
        title: '个人任务',
        openToMembers: true,
        startAt,
        rules: checkinRules,
      },
      `req-personal-${randomUUID()}`,
      `personal-${randomUUID()}`,
    );
    personalActivityId = personal.id;
    await activities.publish(ownerId, personalActivityId, 'req-pub-personal');

    const signinOpen = await activities.create(
      ownerId,
      {
        type: ActivityType.SIGNIN,
        title: '开模式签到',
        groupId,
        openToMembers: true,
        startAt,
        rules: signinRules,
      },
      `req-signin-open-${randomUUID()}`,
      `signin-open-${randomUUID()}`,
    );
    signinOpenId = signinOpen.id;
    await activities.publish(ownerId, signinOpenId, 'req-pub-signin-open');

    const signinClosed = await activities.create(
      ownerId,
      {
        type: ActivityType.SIGNIN,
        title: '关模式签到',
        groupId,
        openToMembers: false,
        startAt,
        rules: signinRules,
      },
      `req-signin-closed-${randomUUID()}`,
      `signin-closed-${randomUUID()}`,
    );
    signinClosedId = signinClosed.id;
    await activities.publish(ownerId, signinClosedId, 'req-pub-signin-closed');
  });

  afterAll(async () => {
    const activityIds = [
      openActivityId,
      closedActivityId,
      personalActivityId,
      signinOpenId,
      signinClosedId,
    ].filter(Boolean);
    await db.signinRecord.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.checkinSession.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.makeupRequest.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.makeupRule.deleteMany({ where: { activityId: { in: activityIds } } });
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId: { in: activityIds } },
      select: { id: true },
    });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: submissions.map((row) => row.id) } },
    });
    await db.checkinSubmission.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.completionFact.deleteMany({ where: { scopeId: { in: activityIds } } });
    await db.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...activityIds, ...submissions.map((row) => row.id)] } },
    });
    await db.auditLog.deleteMany({
      where: { actorId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRuleVersion.deleteMany({ where: { activityId: { in: activityIds } } });
    // Live stats worker may rewrite projections; delete immediately before activity rows.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activityIds } } });
      await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
      await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
      try {
        await db.activity.deleteMany({ where: { id: { in: activityIds } } });
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    if (groupId) {
      await db.userGroupWeeklyStat.deleteMany({ where: { groupId } });
      await db.userGroupMonthlyStat.deleteMany({ where: { groupId } });
      await db.groupMember.deleteMany({ where: { groupId } });
      await db.group.delete({ where: { id: groupId } });
    }
    const userIds = [ownerId, memberId, outsiderId];
    await db.userGlobalStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it('stores personal openToMembers as false and rejects non-members with 404', async () => {
    const row = await db.activity.findUniqueOrThrow({ where: { id: personalActivityId } });
    expect(row.openToMembers).toBe(false);
    const detail = await activities.get(ownerId, personalActivityId);
    expect(detail.openToMembers).toBe(false);
    await expect(
      checkins.create(
        { activityId: personalActivityId, text: '越权', title: '越权' },
        memberId,
        `personal-${randomUUID()}`,
        'req-personal-forbidden',
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('allows circle members to check in when open, and restores LEFT membership', async () => {
    const detail = await activities.get(memberId, openActivityId);
    expect(detail.openToMembers).toBe(true);
    expect(detail.capabilities.canSubmit).toBe(true);
    const created = await checkins.create(
      { activityId: openActivityId, text: '直提', title: '直提' },
      memberId,
      `open-${randomUUID()}`,
      'req-open-checkin',
    );
    expect(
      (
        await db.activityMember.findUnique({
          where: { activityId_userId: { activityId: openActivityId, userId: memberId } },
        })
      )?.status,
    ).toBe('ACTIVE');
    expect(created.id).toBeTruthy();

    await db.activityMember.update({
      where: { activityId_userId: { activityId: openActivityId, userId: memberId } },
      data: { status: 'LEFT', leftAt: new Date() },
    });
    await checkins.create(
      { activityId: openActivityId, text: '恢复', title: '恢复' },
      memberId,
      `restore-${randomUUID()}`,
      'req-restore-checkin',
    );
    expect(
      (
        await db.activityMember.findUnique({
          where: { activityId_userId: { activityId: openActivityId, userId: memberId } },
        })
      )?.status,
    ).toBe('ACTIVE');
  });

  it('rejects closed-mode checkin for circle-only members with ACTIVITY_MEMBERSHIP_REQUIRED', async () => {
    await db.activityMember.deleteMany({
      where: { activityId: closedActivityId, userId: memberId },
    });
    const detail = await activities.get(memberId, closedActivityId);
    expect(detail.openToMembers).toBe(false);
    expect(detail.capabilities.canSubmit).toBe(false);
    await expect(
      checkins.create(
        { activityId: closedActivityId, text: '未邀请', title: '未邀请' },
        memberId,
        `closed-${randomUUID()}`,
        'req-closed-checkin',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ACTIVITY_MEMBERSHIP_REQUIRED' });
    await expect(
      checkins.create(
        { activityId: closedActivityId, text: '圈外', title: '圈外' },
        outsiderId,
        `outsider-${randomUUID()}`,
        'req-outsider-checkin',
      ),
    ).rejects.toMatchObject({ status: 404 });

    await db.activityMember.create({
      data: {
        activityId: closedActivityId,
        userId: memberId,
        status: 'ACTIVE',
        role: 'PARTICIPANT',
        joinedAt: new Date(),
      },
    });
    const allowed = await checkins.create(
      { activityId: closedActivityId, text: '已邀请', title: '已邀请' },
      memberId,
      `invited-${randomUUID()}`,
      'req-invited-checkin',
    );
    expect(allowed.id).toBeTruthy();
  });

  it('applies the same gate to signin and makeup request', async () => {
    await db.activityMember.deleteMany({
      where: { activityId: { in: [signinOpenId, signinClosedId] }, userId: memberId },
    });
    const openSession = await signins.createSession(
      signinOpenId,
      ownerId,
      sessionBody(),
      `sess-open-${randomUUID()}`,
      'req-sess-open',
    );
    await signins.sign(openSession.id, memberId, `signin-open-${randomUUID()}`, 'req-signin-open');
    expect(
      (
        await db.activityMember.findUnique({
          where: { activityId_userId: { activityId: signinOpenId, userId: memberId } },
        })
      )?.status,
    ).toBe('ACTIVE');

    const closedSession = await signins.createSession(
      signinClosedId,
      ownerId,
      sessionBody(),
      `sess-closed-${randomUUID()}`,
      'req-sess-closed',
    );
    await expect(
      signins.sign(
        closedSession.id,
        memberId,
        `signin-closed-${randomUUID()}`,
        'req-signin-closed',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ACTIVITY_MEMBERSHIP_REQUIRED' });

    await db.makeupRule.create({
      data: {
        activityId: closedActivityId,
        enabled: true,
        requestWindowDays: 30,
        monthlyQuota: null,
        activityQuota: null,
        requiresApproval: false,
        restoreStreak: true,
        countForLeaderboard: true,
        version: 1,
      },
    });
    await db.activityMember.deleteMany({
      where: { activityId: closedActivityId, userId: memberId },
    });
    const targetDate = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await expect(
      makeups.request(
        closedActivityId,
        memberId,
        { targetDate, reason: '补卡测试' },
        `makeup-${randomUUID()}`,
        'req-makeup-closed',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ACTIVITY_MEMBERSHIP_REQUIRED' });
  });

  it('lets the owner toggle openToMembers with audit and immediate canSubmit effect', async () => {
    await activities.update(ownerId, openActivityId, { openToMembers: false }, 'req-toggle-off');
    const afterClose = await activities.get(memberId, openActivityId);
    expect(afterClose.openToMembers).toBe(false);
    expect(
      (
        await db.activityMember.findUnique({
          where: { activityId_userId: { activityId: openActivityId, userId: memberId } },
        })
      )?.status,
    ).toBe('ACTIVE');
    expect(afterClose.capabilities.canSubmit).toBe(true);

    await db.activityMember.deleteMany({
      where: { activityId: openActivityId, userId: memberId },
    });
    expect((await activities.get(memberId, openActivityId)).capabilities.canSubmit).toBe(false);

    await activities.update(ownerId, openActivityId, { openToMembers: true }, 'req-toggle-on');
    expect((await activities.get(memberId, openActivityId)).capabilities.canSubmit).toBe(true);
    const auditRow = await db.auditLog.findFirst({
      where: { action: 'ACTIVITY_PARTICIPATION_CHANGED', targetId: openActivityId },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRow).toBeTruthy();
  });
});
