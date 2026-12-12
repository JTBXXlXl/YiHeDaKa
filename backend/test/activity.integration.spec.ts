import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import {
  ActivityStatus,
  ActivityType,
  GroupJoinPolicy,
  GroupVisibility,
  PrismaClient,
  UploadCategory,
} from '@prisma/client';
import { FileService } from '../src/modules/file/file.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ActivityGroupLifecycleService } from '../src/modules/activity/activity-group-lifecycle.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M2-BE-03 activities against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groupService = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const access = new GroupActivityAccessService(client, groupService);
  const lifecycle = new ActivityGroupLifecycleService(audit, outbox);
  const safety = { assertTextAllowed: () => Promise.resolve() } as unknown as ContentSafetyService;
  const management = new GroupManagementService(
    client,
    groupService,
    audit,
    outbox,
    lifecycle,
    safety,
  );
  const activities = new ActivityService(
    client,
    access,
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const files = new FileService(client, {} as StorageGateway, {} as UploadPolicy, audit);
  const users: string[] = [];
  const groupIds: string[] = [];
  const activityIds: string[] = [];
  const fileIds: string[] = [];
  const uploadSessionIds: string[] = [];
  const submissionIds: string[] = [];
  const future = new Date(Date.now() + 7 * 86_400_000).toISOString();

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `activity-${id}` } });
    return id;
  }

  async function group(owner: string) {
    const result = await groupService.create(
      owner,
      {
        name: '活动群组',
        visibility: GroupVisibility.DISCOVERABLE,
        joinPolicy: GroupJoinPolicy.DIRECT,
      },
      `req_group_${randomUUID()}`,
      `group-${randomUUID()}`,
    );
    groupIds.push(result.id);
    return result.id;
  }

  async function image(ownerId: string) {
    const session = await db.uploadSession.create({
      data: {
        ownerId,
        batchId: randomUUID(),
        requestKey: `m12-${randomUUID()}`,
        requestHash: '0'.repeat(64),
        bucket: 'test',
        objectKey: `m12/${randomUUID()}.png`,
        originalName: 'cover.png',
        mimeType: 'image/png',
        sizeBytes: 10n,
        category: UploadCategory.IMAGE,
        status: 'UPLOADED',
        expiresAt: new Date(Date.now() + 86_400_000),
        uploadedAt: new Date(),
      },
    });
    uploadSessionIds.push(session.id);
    const file = await db.file.create({
      data: {
        uploadSessionId: session.id,
        ownerId,
        bucket: 'test',
        objectKey: session.objectKey,
        originalName: 'cover.png',
        mimeType: 'image/png',
        sizeBytes: 10n,
        category: UploadCategory.IMAGE,
        auditStatus: 'PASSED',
        uploadedAt: new Date(),
      },
    });
    fileIds.push(file.id);
    return file.id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    const ids = [...activityIds, ...groupIds];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((item) => item.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.auditLog.deleteMany({
      where: { targetType: { in: ['Activity', 'Group'] }, targetId: { in: ids } },
    });
    await db.activityMember.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.checkinSubmission.deleteMany({ where: { id: { in: submissionIds } } });
    await db.activityRule.deleteMany({ where: { activityId: { in: activityIds } } });
    // Live statistics worker may materialize projections for published activities.
    await db.userActivityDailyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId: { in: activityIds } } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.activity.deleteMany({ where: { id: { in: activityIds } } });
    await db.groupManagementLog.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.file.deleteMany({ where: { id: { in: fileIds } } });
    await db.uploadSession.deleteMany({ where: { id: { in: uploadSessionIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('creates a personal draft idempotently, freezes rules and follows the state machine', async () => {
    const owner = await user();
    const outsider = await user();
    const body = {
      type: ActivityType.CHECKIN,
      title: '每日阅读',
      endAt: future,
      rules: { dailySubmissionLimit: 3 },
    };
    const created = await activities.create(
      owner,
      body,
      'req_activity_create',
      'activity-create-key',
    );
    activityIds.push(created.id);
    const retry = await activities.create(owner, body, 'req_activity_retry', 'activity-create-key');
    expect(retry.id).toBe(created.id);
    expect(
      await db.activity.count({ where: { ownerId: owner, creationKey: 'activity-create-key' } }),
    ).toBe(1);
    expect(
      await db.activityMember.count({ where: { activityId: created.id, role: 'OWNER' } }),
    ).toBe(1);
    await expect(activities.get(outsider, created.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(activities.publish(outsider, created.id, 'req_bad_publish')).rejects.toMatchObject(
      { code: 'RESOURCE_NOT_FOUND' },
    );
    await expect(activities.end(owner, created.id, 'req_early_end')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await activities.publish(owner, created.id, 'req_publish')).status).toBe(
      ActivityStatus.PUBLISHED,
    );
    await activities.publish(owner, created.id, 'req_publish_retry');
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: created.id, eventType: 'Activity.Published' },
      }),
    ).toBe(1);
    await expect(
      activities.update(
        owner,
        created.id,
        { rules: { dailySubmissionLimit: 4 } },
        'req_core_change',
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      (await activities.update(owner, created.id, { title: '每日精读' }, 'req_title_change')).title,
    ).toBe('每日精读');
    expect((await activities.end(owner, created.id, 'req_end')).status).toBe(ActivityStatus.ENDED);
    await activities.end(owner, created.id, 'req_end_retry');
    expect((await activities.archive(owner, created.id, 'req_archive')).status).toBe(
      ActivityStatus.ARCHIVED,
    );
    await activities.archive(owner, created.id, 'req_archive_retry');
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: created.id, eventType: 'Activity.Archived' },
      }),
    ).toBe(1);
  });

  it('serializes concurrent creates with the same key', async () => {
    const owner = await user();
    const body = { type: ActivityType.SIGNIN, title: '并发签到' };
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        activities.create(owner, body, `req_concurrent_${index}`, 'activity-concurrent-key'),
      ),
    );
    activityIds.push(results[0].id);
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(
      await db.activity.count({
        where: { ownerId: owner, creationKey: 'activity-concurrent-key' },
      }),
    ).toBe(1);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: results[0].id, eventType: 'Activity.DraftCreated' },
      }),
    ).toBe(1);
  });

  it('enforces group creation and activity object permissions', async () => {
    const owner = await user();
    const admin = await user();
    const member = await user();
    const outsider = await user();
    const groupId = await group(owner);
    await groupService.apply(admin, groupId, 'req_join_admin');
    await groupService.apply(member, groupId, 'req_join_member');
    await management.setAdmin(owner, groupId, admin, true, 'req_grant_admin');
    await expect(
      activities.create(
        member,
        { type: ActivityType.SIGNIN, title: '成员建活动', groupId },
        'req_member_create',
        'member-create-key',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      activities.create(
        outsider,
        { type: ActivityType.SIGNIN, title: '外部建活动', groupId },
        'req_outsider_create',
        'outsider-create-key',
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    const created = await activities.create(
      admin,
      { type: ActivityType.SIGNIN, title: '群组签到', groupId, endAt: future },
      'req_admin_activity',
      'admin-activity-key',
    );
    activityIds.push(created.id);
    await expect(activities.get(owner, created.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(
      activities.publish(owner, created.id, 'req_owner_publish_other'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await activities.publish(admin, created.id, 'req_admin_publish');
    const summary = await activities.get(member, created.id);
    expect(summary.capabilities.canManage).toBe(false);
    // M16 默认 openToMembers=true：有效圈成员可提交（无需先成活动成员）
    expect(summary.capabilities.canSubmit).toBe(true);
    expect(summary.openToMembers).toBe(true);
    await expect(activities.get(outsider, created.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(
      (await activities.list(member, { page: 1, pageSize: 20 })).items.some(
        (item) => item.id === created.id,
      ),
    ).toBe(true);
  });

  it('pages only visible tasks in a group and revokes the list after leaving', async () => {
    const owner = await user();
    const member = await user();
    const outsider = await user();
    const groupId = await group(owner);
    const otherGroupId = await group(owner);
    await groupService.apply(member, groupId, 'req_m12_join');
    const first = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '任务一', groupId },
      'req_m12_first',
      `m12-first-${randomUUID()}`,
    );
    const second = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '任务二', groupId },
      'req_m12_second',
      `m12-second-${randomUUID()}`,
    );
    const draft = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '草稿', groupId },
      'req_m12_draft',
      `m12-draft-${randomUUID()}`,
    );
    const other = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '别圈任务', groupId: otherGroupId },
      'req_m12_other',
      `m12-other-${randomUUID()}`,
    );
    activityIds.push(first.id, second.id, draft.id, other.id);
    await activities.publish(owner, first.id, 'req_m12_publish_first');
    await activities.publish(owner, second.id, 'req_m12_publish_second');

    const firstPage = await activities.list(member, { groupId, page: 1, pageSize: 1 });
    const secondPage = await activities.list(member, { groupId, page: 2, pageSize: 1 });
    expect(firstPage.total).toBe(2);
    expect(secondPage.total).toBe(2);
    expect(new Set([...firstPage.items, ...secondPage.items].map((item) => item.id))).toEqual(
      new Set([first.id, second.id]),
    );
    expect(
      (await activities.list(owner, { groupId, page: 1, pageSize: 20 })).items.map(
        (item) => item.id,
      ),
    ).toContain(draft.id);
    await expect(
      activities.list(outsider, { groupId, page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(
      activities.list(member, { groupId: otherGroupId, page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await management.leave(member, groupId, 'req_m12_leave');
    await expect(activities.list(member, { groupId, page: 1, pageSize: 20 })).rejects.toMatchObject(
      { code: 'RESOURCE_NOT_FOUND' },
    );
  });

  it('binds profile media and limits private file metadata to group members', async () => {
    const owner = await user();
    const member = await user();
    const outsider = await user();
    const groupId = await group(owner);
    await groupService.apply(member, groupId, 'req_m12_profile_join');
    expect(
      (await groupService.search(outsider, { page: 1, pageSize: 20, q: '活动群组' })).items.some(
        (item) => item.id === groupId,
      ),
    ).toBe(true);
    const coverFileId = await image(owner);
    const updated = await groupService.update(
      owner,
      groupId,
      { coverFileId, tags: ['阅读', '每日'], visibility: GroupVisibility.PRIVATE },
      'req_m12_profile_update',
    );
    expect(updated).toMatchObject({ coverFileId, tags: ['阅读', '每日'], memberCount: 2 });
    await expect(
      groupService.update(
        owner,
        groupId,
        { tags: ['一', '二', '三', '四', '五', '六'] },
        'req_m12_tags_limit',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      (await groupService.mine(member, { page: 1, pageSize: 20 })).items.some(
        (item) => item.id === groupId,
      ),
    ).toBe(true);
    expect(
      (await groupService.search(outsider, { page: 1, pageSize: 20, q: '活动群组' })).items.some(
        (item) => item.id === groupId,
      ),
    ).toBe(false);
    expect((await files.metadata(coverFileId, member)).id).toBe(coverFileId);
    await expect(files.metadata(coverFileId, outsider)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    const activityCover = await image(owner);
    const overviewImage = await image(owner);
    await expect(
      activities.create(
        owner,
        {
          type: ActivityType.CHECKIN,
          title: '媒体超限',
          groupId,
          overviewMediaFileIds: Array.from({ length: 12 }, () => randomUUID()),
        },
        'req_m12_media_limit',
        `m12-limit-${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const created = await activities.create(
      owner,
      {
        type: ActivityType.CHECKIN,
        title: '资料任务',
        groupId,
        coverFileId: activityCover,
        overviewMediaFileIds: [overviewImage],
      },
      'req_m12_activity_profile',
      `m12-profile-${randomUUID()}`,
    );
    activityIds.push(created.id);
    expect(created.coverFileId).toBe(activityCover);
    expect(created.overviewMediaFileIds).toEqual([overviewImage]);
    await activities.publish(owner, created.id, 'req_m12_profile_publish');
    const submission = await db.checkinSubmission.create({
      data: {
        activityId: created.id,
        userId: member,
        targetDate: new Date('2026-11-18'),
        submittedAt: new Date(),
        idempotencyKey: `m12-${randomUUID()}`,
        requestHash: '0'.repeat(64),
      },
    });
    submissionIds.push(submission.id);
    expect((await activities.get(member, created.id)).checkinUserCount).toBe(1);
    expect(
      (await activities.list(member, { groupId, page: 1, pageSize: 20 })).items.find(
        (item) => item.id === created.id,
      )?.checkinUserCount,
    ).toBe(1);
    expect((await files.metadata(activityCover, member)).id).toBe(activityCover);
    expect((await files.metadata(overviewImage, member)).id).toBe(overviewImage);
    await expect(files.metadata(activityCover, outsider)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await activities.update(
      owner,
      created.id,
      { overviewMediaFileIds: [] },
      'req_m12_clear_overview',
    );
    expect((await db.file.findUniqueOrThrow({ where: { id: overviewImage } })).status).toBe(
      'UPLOADED',
    );
    await expect(files.metadata(overviewImage, member)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await groupService.update(owner, groupId, { coverFileId: null }, 'req_m12_clear_group_cover');
    expect((await db.file.findUniqueOrThrow({ where: { id: coverFileId } })).status).toBe(
      'UPLOADED',
    );
  });

  it('ends published group activities in the dissolve transaction and keeps draft blocked', async () => {
    const owner = await user();
    const groupId = await group(owner);
    const published = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '运行活动', groupId, endAt: future },
      'req_running',
      'running-activity-key',
    );
    const draft = await activities.create(
      owner,
      { type: ActivityType.SIGNIN, title: '未发布活动', groupId },
      'req_draft',
      'draft-activity-key',
    );
    activityIds.push(published.id, draft.id);
    await activities.publish(owner, published.id, 'req_publish_running');
    await management.dissolve(owner, groupId, true, 'req_dissolve_with_activities');
    expect((await db.activity.findUniqueOrThrow({ where: { id: published.id } })).status).toBe(
      ActivityStatus.ENDED,
    );
    expect((await db.activity.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
      ActivityStatus.DRAFT,
    );
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: published.id, eventType: 'Activity.Ended' },
      }),
    ).toBe(1);
    await expect(
      activities.publish(owner, draft.id, 'req_publish_after_dissolve'),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });

  it('rolls back draft creation and group dissolve when Outbox fails', async () => {
    const owner = await user();
    const failedOutbox = {
      enqueue: () => Promise.reject(new Error('outbox unavailable')),
    } as unknown as OutboxService;
    const failingActivity = new ActivityService(
      client,
      access,
      new ActivityRulePolicy(),
      audit,
      failedOutbox,
      allowContentSafety,
    );
    await expect(
      failingActivity.create(
        owner,
        { type: ActivityType.CHECKIN, title: '回滚活动' },
        'req_fail_create',
        'failed-activity-key',
      ),
    ).rejects.toThrow('outbox unavailable');
    expect(
      await db.activity.count({ where: { ownerId: owner, creationKey: 'failed-activity-key' } }),
    ).toBe(0);
    const groupId = await group(owner);
    const published = await activities.create(
      owner,
      { type: ActivityType.CHECKIN, title: '故障运行活动', groupId, endAt: future },
      'req_fault_activity',
      'fault-activity-key',
    );
    activityIds.push(published.id);
    await activities.publish(owner, published.id, 'req_fault_publish');
    const failingLifecycle = new ActivityGroupLifecycleService(audit, failedOutbox);
    const failingManagement = new GroupManagementService(
      client,
      groupService,
      audit,
      outbox,
      failingLifecycle,
      safety,
    );
    await expect(
      failingManagement.dissolve(owner, groupId, true, 'req_fault_dissolve'),
    ).rejects.toThrow('outbox unavailable');
    expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).status).toBe('ACTIVE');
    expect((await db.activity.findUniqueOrThrow({ where: { id: published.id } })).status).toBe(
      'PUBLISHED',
    );
  });
});
