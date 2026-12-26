import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import {
  ActivityJoinPolicy,
  ActivityType,
  GroupJoinPolicy,
  GroupVisibility,
  InviteTargetType,
  PrismaClient,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { InviteService } from '../src/modules/invite/invite.service';

describe('M2-BE-04 invite integration', () => {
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
  const activities = new ActivityService(
    client,
    new GroupActivityAccessService(client, groups),
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const invites = new InviteService(client, groups, activities, audit, outbox);
  const users: string[] = [];
  const groupIds: string[] = [];
  const activityIds: string[] = [];
  const inviteIds: string[] = [];

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `invite-${id}` } });
    return id;
  }

  async function group(owner: string, joinPolicy: GroupJoinPolicy) {
    const result = await groups.create(
      owner,
      { name: '邀请群组', joinPolicy, visibility: GroupVisibility.PRIVATE },
      `req_${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupIds.push(result.id);
    return result.id;
  }

  async function activity(owner: string, joinPolicy: ActivityJoinPolicy) {
    const created = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '邀请活动', joinPolicy, targetCheckinDays: 30 },
      `req_${randomUUID()}`,
      `activity-${randomUUID()}`,
    );
    activityIds.push(created.id);
    await activities.publish(owner, created.id, `req_${randomUUID()}`);
    return created.id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    const ids = [...inviteIds, ...activityIds, ...groupIds];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((event) => event.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.auditLog.deleteMany({
      where: { targetType: { in: ['Invite', 'Group', 'Activity'] }, targetId: { in: ids } },
    });
    await db.inviteClaim.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.inviteEvent.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.inviteChannel.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.invite.deleteMany({ where: { id: { in: inviteIds } } });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    await db.groupManagementLog.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('rejoins via the same invite claim after leave (B2-26)', async () => {
    const owner = await user();
    const member = await user();
    const groupId = await group(owner, GroupJoinPolicy.DIRECT);
    const firstInvite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId, maxUses: 5 },
      'req_rejoin_first_invite',
    );
    inviteIds.push(firstInvite.id);
    expect((await invites.join(member, firstInvite.code, 'req_rejoin_first_join')).status).toBe(
      'ACTIVE',
    );
    expect(
      (await db.groupMember.findUniqueOrThrow({ where: { groupId_userId: { groupId, userId: member } } }))
        .status,
    ).toBe('ACTIVE');
    expect((await management.leave(member, groupId, 'req_rejoin_leave')).memberStatus).toBe('LEFT');
    expect(
      (await invites.join(member, firstInvite.code, 'req_rejoin_old_claim')).status,
    ).toBe('ACTIVE');
    const row = await db.groupMember.findUniqueOrThrow({
      where: { groupId_userId: { groupId, userId: member } },
    });
    expect(row.status).toBe('ACTIVE');
    expect(row.role).toBe('MEMBER');
    expect(row.leftAt).toBeNull();
    expect(await db.inviteClaim.count({ where: { inviteId: firstInvite.id, userId: member } })).toBe(
      1,
    );
  });

  it('hashes a targeted private group code and joins once under concurrency', async () => {
    const owner = await user();
    const target = await user();
    const outsider = await user();
    const groupId = await group(owner, GroupJoinPolicy.DIRECT);
    const invite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId, targetUserId: target, maxUses: 1 },
      'req_invite_create',
    );
    inviteIds.push(invite.id);
    expect(invite.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await db.invite.findUniqueOrThrow({ where: { id: invite.id } })).codeHash).not.toBe(
      invite.code,
    );
    await expect(invites.resolve(outsider, invite.code)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(invites.join(outsider, invite.code, 'req_wrong_target')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        invites.join(target, invite.code, `req_join_${index}`),
      ),
    );
    expect(results.every((result) => result.status === 'ACTIVE')).toBe(true);
    expect(
      await db.groupMember.count({ where: { groupId, userId: target, status: 'ACTIVE' } }),
    ).toBe(1);
    expect((await db.invite.findUniqueOrThrow({ where: { id: invite.id } })).usedCount).toBe(1);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: invite.id, eventType: 'Invite.Joined' } }),
    ).toBe(1);
    await invites.revoke(owner, invite.id, 'req_revoke');
    await invites.revoke(owner, invite.id, 'req_revoke_repeat');
    expect((await invites.resolve(target, invite.code)).status).toBe('REVOKED');
    expect((await invites.join(target, invite.code, 'req_repeat_revoked')).status).toBe('ACTIVE');
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: invite.id, eventType: 'Invite.Revoked' },
      }),
    ).toBe(1);
  });

  it('creates group approval requests and activity approval claims', async () => {
    const owner = await user();
    const applicant = await user();
    const groupId = await group(owner, GroupJoinPolicy.APPROVAL);
    const groupInvite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId },
      'req_group_approval_invite',
    );
    inviteIds.push(groupInvite.id);
    const groupResult = await invites.join(applicant, groupInvite.code, 'req_group_apply');
    expect(groupResult.status).toBe('PENDING');
    expect((await invites.join(applicant, groupInvite.code, 'req_group_repeat')).claimId).toBe(
      groupResult.claimId,
    );
    expect(
      await db.groupApplication.count({ where: { groupId, userId: applicant, status: 'PENDING' } }),
    ).toBe(1);
    const application = await db.groupApplication.findFirstOrThrow({
      where: { groupId, userId: applicant, status: 'PENDING' },
    });
    await groups.review(owner, groupId, application.id, true, 'req_group_approve');
    const reviewEvent = await db.outboxEvent.findFirstOrThrow({
      where: { aggregateId: groupId, eventType: 'Group.JoinApproved' },
      orderBy: { createdAt: 'desc' },
    });
    const queuedReview = {
      eventId: reviewEvent.id,
      aggregateType: reviewEvent.aggregateType,
      aggregateId: reviewEvent.aggregateId,
      eventType: reviewEvent.eventType,
      version: reviewEvent.version,
      payload: reviewEvent.payload,
      requestId: reviewEvent.requestId,
      occurredAt: reviewEvent.createdAt.toISOString(),
    };
    const handlers = new EventHandlerRegistry();
    await db.$transaction((tx) => handlers.dispatch(queuedReview, tx));
    await db.$transaction((tx) => handlers.dispatch(queuedReview, tx));
    expect(
      await db.inviteEvent.count({
        where: { inviteId: groupInvite.id, eventType: 'JOIN_SUCCESS' },
      }),
    ).toBe(1);
    const rejectedUser = await user();
    await invites.join(rejectedUser, groupInvite.code, 'req_group_reject_apply');
    const rejectedApplication = await db.groupApplication.findFirstOrThrow({
      where: { groupId, userId: rejectedUser, status: 'PENDING' },
    });
    await groups.review(owner, groupId, rejectedApplication.id, false, 'req_group_reject');
    const rejectionEvent = await db.outboxEvent.findFirstOrThrow({
      where: { aggregateId: groupId, eventType: 'Group.JoinRejected' },
      orderBy: { createdAt: 'desc' },
    });
    await db.$transaction((tx) =>
      handlers.dispatch(
        {
          eventId: rejectionEvent.id,
          aggregateType: rejectionEvent.aggregateType,
          aggregateId: rejectionEvent.aggregateId,
          eventType: rejectionEvent.eventType,
          version: rejectionEvent.version,
          payload: rejectionEvent.payload,
          requestId: rejectionEvent.requestId,
          occurredAt: rejectionEvent.createdAt.toISOString(),
        },
        tx,
      ),
    );
    expect(
      await db.inviteEvent.count({ where: { inviteId: groupInvite.id, eventType: 'REJECTED' } }),
    ).toBe(1);
    expect(
      (await invites.join(applicant, groupInvite.code, 'req_group_after_approve')).status,
    ).toBe('ACTIVE');
    const activityId = await activity(owner, ActivityJoinPolicy.APPROVAL);
    const activityInvite = await invites.create(
      owner,
      { targetType: InviteTargetType.ACTIVITY, targetId: activityId },
      'req_activity_approval_invite',
    );
    inviteIds.push(activityInvite.id);
    const activityResult = await invites.join(applicant, activityInvite.code, 'req_activity_apply');
    expect(activityResult.status).toBe('PENDING');
    await expect(
      invites.reviewActivity(
        applicant,
        activityInvite.id,
        activityResult.claimId!,
        true,
        'req_self_approve',
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(
      (
        await invites.reviewActivity(
          owner,
          activityInvite.id,
          activityResult.claimId!,
          true,
          'req_approve',
        )
      ).status,
    ).toBe('ACTIVE');
    expect(
      (
        await invites.reviewActivity(
          owner,
          activityInvite.id,
          activityResult.claimId!,
          true,
          'req_approve_repeat',
        )
      ).status,
    ).toBe('ACTIVE');
    expect(
      await db.activityMember.count({ where: { activityId, userId: applicant, status: 'ACTIVE' } }),
    ).toBe(1);
  });

  it('rejects expired, revoked and exhausted invitations', async () => {
    const owner = await user();
    const first = await user();
    const second = await user();
    const groupId = await group(owner, GroupJoinPolicy.DIRECT);
    const invite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId, maxUses: 1 },
      'req_cap_invite',
    );
    inviteIds.push(invite.id);
    await invites.join(first, invite.code, 'req_first');
    expect((await invites.resolve(second, invite.code)).status).toBe('EXHAUSTED');
    await expect(invites.join(second, invite.code, 'req_second')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const revoked = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId },
      'req_revoked_invite',
    );
    inviteIds.push(revoked.id);
    await invites.revoke(owner, revoked.id, 'req_revoked');
    await expect(invites.join(second, revoked.code, 'req_revoked_join')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const expired = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId },
      'req_expired_invite',
    );
    inviteIds.push(expired.id);
    await db.invite.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await invites.resolve(second, expired.code)).status).toBe('EXPIRED');
    await expect(invites.join(second, expired.code, 'req_expired_join')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('directly joins an activity and keeps rejected approval stable', async () => {
    const owner = await user();
    const directUser = await user();
    const rejectedUser = await user();
    const directId = await activity(owner, ActivityJoinPolicy.DIRECT);
    const directInvite = await invites.create(
      owner,
      { targetType: InviteTargetType.ACTIVITY, targetId: directId },
      'req_direct_activity_invite',
    );
    inviteIds.push(directInvite.id);
    expect(
      (await invites.join(directUser, directInvite.code, 'req_direct_activity_join')).status,
    ).toBe('ACTIVE');
    expect(
      (await invites.join(directUser, directInvite.code, 'req_direct_activity_repeat')).status,
    ).toBe('ACTIVE');
    expect(
      await db.activityMember.count({
        where: { activityId: directId, userId: directUser, status: 'ACTIVE' },
      }),
    ).toBe(1);
    const approvalId = await activity(owner, ActivityJoinPolicy.APPROVAL);
    const approvalInvite = await invites.create(
      owner,
      { targetType: InviteTargetType.ACTIVITY, targetId: approvalId },
      'req_reject_activity_invite',
    );
    inviteIds.push(approvalInvite.id);
    const claim = await invites.join(
      rejectedUser,
      approvalInvite.code,
      'req_reject_activity_apply',
    );
    expect(
      (
        await invites.reviewActivity(
          owner,
          approvalInvite.id,
          claim.claimId!,
          false,
          'req_reject_activity',
        )
      ).status,
    ).toBe('REJECTED');
    expect(
      (await invites.join(rejectedUser, approvalInvite.code, 'req_rejected_repeat')).status,
    ).toBe('REJECTED');
    expect(
      await db.activityMember.count({ where: { activityId: approvalId, userId: rejectedUser } }),
    ).toBe(0);
  });

  it('rolls back invite creation and join when Outbox fails', async () => {
    const owner = await user();
    const member = await user();
    const groupId = await group(owner, GroupJoinPolicy.DIRECT);
    const badOutbox = {
      enqueue: () => Promise.reject(new Error('outbox unavailable')),
    } as unknown as OutboxService;
    const failingInvites = new InviteService(client, groups, activities, audit, badOutbox);
    await expect(
      failingInvites.create(
        owner,
        { targetType: InviteTargetType.GROUP, targetId: groupId },
        'req_fail_create',
      ),
    ).rejects.toThrow('outbox unavailable');
    expect(await db.invite.count({ where: { groupId } })).toBe(0);
    const invite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: groupId },
      'req_ok_create',
    );
    inviteIds.push(invite.id);
    await expect(failingInvites.join(member, invite.code, 'req_fail_join')).rejects.toThrow(
      'outbox unavailable',
    );
    expect(await db.inviteClaim.count({ where: { inviteId: invite.id } })).toBe(0);
    expect((await db.invite.findUniqueOrThrow({ where: { id: invite.id } })).usedCount).toBe(0);
    expect(await db.groupMember.count({ where: { groupId, userId: member } })).toBe(0);
  });
});
