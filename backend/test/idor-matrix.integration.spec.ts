import { createRetainedActivity, removeRetainedPlans } from './helpers/retained-activity-fixture';
import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  ActivityType,
  FileStatus,
  GroupJoinPolicy,
  GroupVisibility,
  PrismaClient,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { ErrorCode } from '../src/common/errors/error-codes';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { FeedbackService } from '../src/modules/feedback/feedback.service';
import { StaffFeedbackService } from '../src/modules/feedback/staff-feedback.service';
import { FileService } from '../src/modules/file/file.service';
import { FileAccessMode } from '../src/modules/file/file.dto';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { GroupService } from '../src/modules/group/group.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

jest.setTimeout(60_000);

const hidden = { status: 404, code: ErrorCode.RESOURCE_NOT_FOUND };
const denied = { status: 403, code: ErrorCode.FORBIDDEN };

describe('M8-BE-01 IDOR matrix (object-level auth)', () => {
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
  const inbox = new InboxService(client);
  const interactions = new CheckinInteractionService(
    client,
    audit,
    inbox,
    { assertBindable: jest.fn() } as unknown as FileService,
    {
      assertTextAllowed: jest.fn().mockResolvedValue(undefined),
    } as unknown as ContentSafetyService,
  );
  const history = new CheckinHistoryService(client);
  const lifecycle = new CheckinLifecycleService(
    client,
    { assertBindable: jest.fn() } as unknown as FileService,
    audit,
    outbox,
    allowContentSafety,
  );
  const encryptionKey = randomBytes(32).toString('base64');
  const config = {
    get: (key: keyof EnvironmentVariables) =>
      key === 'PHONE_ENCRYPTION_KEY'
        ? encryptionKey
        : key === 'COS_MODE'
          ? 'local'
          : key === 'LOCAL_STORAGE_ROOT'
            ? `storage/test-idor-${randomUUID()}`
            : '',
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const feedback = new FeedbackService(client, audit, config);
  const roles = new PlatformRoleService(client, audit);
  const staffFeedback = new StaffFeedbackService(client, audit, roles, config);
  const files = new FileService(
    client,
    new StorageGateway(config),
    new UploadPolicy(config),
    audit,
  );

  const ownerId = randomUUID();
  const memberId = randomUUID();
  const outsiderId = randomUUID();
  const unknownId = randomUUID();
  let groupId = '';
  let activityId = '';
  let submissionId = '';
  let ticketId = '';
  let fileId = '';

  const checkinRules = {
    dailySubmissionLimit: 10,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 500 },
      minimumContentTypes: 1,
    },
  };

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberId, outsiderId].map((id) => ({ id, openid: `m8-idor-${id}` })),
    });
    const group = await groups.create(
      ownerId,
      {
        name: 'M8 IDOR 圈',
        visibility: GroupVisibility.PRIVATE,
        joinPolicy: GroupJoinPolicy.APPROVAL,
      },
      `req-g-${randomUUID()}`,
      `g-${randomUUID()}`,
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
    const activity = await createRetainedActivity(
      activities,
      db,
      ownerId,
      {
        type: ActivityType.CHECKIN,
        title: 'M8 IDOR 任务',
        groupId,
        openToMembers: true,
        targetCheckinDays: 30,
        rules: checkinRules,
      },
      `req-a-${randomUUID()}`,
      `a-${randomUUID()}`,
    );
    activityId = activity.id;
    await activities.publish(ownerId, activityId, `pub-${randomUUID()}`);

    submissionId = randomUUID();
    await db.checkinSubmission.create({
      data: {
        id: submissionId,
        activityId,
        userId: ownerId,
        targetDate: new Date('2026-11-19T00:00:00Z'),
        submittedAt: new Date(),
        status: 'VALID',
        idempotencyKey: `idor-${randomUUID()}`,
        requestHash: 'c'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '本人打卡',
            contentText: '内容',
            changeType: 'CREATE',
            createdBy: ownerId,
          },
        },
      },
    });

    const ticket = await feedback.create(
      ownerId,
      {
        category: 'BUG',
        subject: 'IDOR 工单',
        description: '越权探测',
        contactPhone: '+8613800138000',
      },
      `fb-${randomUUID().slice(0, 12)}`,
      `req-fb-${randomUUID()}`,
    );
    ticketId = ticket.id;

    fileId = randomUUID();
    const objectKey = `uploads/${ownerId}/00000000-0000-0000-0000-000000000000/${fileId}.jpg`;
    await db.uploadSession.create({
      data: {
        id: fileId,
        ownerId,
        batchId: randomUUID(),
        requestKey: `idor-${fileId}`,
        requestHash: 'b'.repeat(64),
        bucket: 'test',
        objectKey,
        originalName: 'idor.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: BigInt(64),
        category: UploadCategory.IMAGE,
        status: UploadStatus.UPLOADED,
        expiresAt: new Date(Date.now() + 600_000),
        uploadedAt: new Date(),
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: fileId,
        ownerId,
        bucket: 'test',
        objectKey,
        originalName: 'idor.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: BigInt(64),
        category: UploadCategory.IMAGE,
        status: FileStatus.UPLOADED,
        uploadedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await removeRetainedPlans(db, [groupId]);
    await db.feedbackAttachment.deleteMany({ where: { ticketId } });
    await db.feedbackMessage.deleteMany({ where: { ticketId } });
    await db.feedbackTicket.deleteMany({ where: { id: ticketId } });
    await db.checkinComment.deleteMany({ where: { submissionId } });
    await db.checkinLike.deleteMany({ where: { submissionId } });
    await db.checkinSubmissionVersion.deleteMany({ where: { submissionId } });
    await db.checkinSubmission.deleteMany({ where: { id: submissionId } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activityRuleVersion.deleteMany({ where: { activityId } });
    await db.outboxEvent.deleteMany({
      where: { aggregateId: { in: [groupId, activityId, submissionId, ticketId] } },
    });
    await db.auditLog.deleteMany({
      where: { actorId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.activity.deleteMany({ where: { id: activityId } });
    await db.userGroupWeeklyStat.deleteMany({ where: { groupId } });
    await db.userGroupMonthlyStat.deleteMany({ where: { groupId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.deleteMany({ where: { id: groupId } });
    await db.file.deleteMany({ where: { id: fileId } });
    await db.uploadSession.deleteMany({ where: { id: fileId } });
    await db.userGlobalStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.userWeeklyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.userMonthlyReadingStat.deleteMany({
      where: { userId: { in: [ownerId, memberId, outsiderId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId, outsiderId] } } });
    await db.$disconnect();
  });

  it('hides group and activity from outsiders; forged ids look the same; member cannot manage', async () => {
    await expect(groups.get(outsiderId, groupId)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.GROUP_INVITE_REQUIRED,
    });
    await expect(groups.get(outsiderId, unknownId)).rejects.toMatchObject(hidden);
    await expect(
      groups.update(outsiderId, groupId, { name: '篡改' }, `req-${randomUUID()}`),
    ).rejects.toMatchObject(hidden);
    await expect(
      groups.update(memberId, groupId, { name: '成员改名' }, `req-${randomUUID()}`),
    ).rejects.toMatchObject(denied);

    await expect(activities.get(outsiderId, activityId)).rejects.toMatchObject(hidden);
    await expect(activities.get(outsiderId, unknownId)).rejects.toMatchObject(hidden);
    await expect(
      activities.update(outsiderId, activityId, { title: '篡改' }, `req-${randomUUID()}`),
    ).rejects.toMatchObject(hidden);
    await expect(
      activities.update(memberId, activityId, { title: '成员改标题' }, `req-${randomUUID()}`),
    ).rejects.toMatchObject(denied);
  });

  it('hides checkin record/comment/like and delete from outsiders; forged submission ids match', async () => {
    await expect(history.detail(outsiderId, submissionId)).rejects.toMatchObject(hidden);
    await expect(history.detail(outsiderId, unknownId)).rejects.toMatchObject(hidden);
    await expect(interactions.detail(submissionId, outsiderId)).rejects.toMatchObject(hidden);
    await expect(
      interactions.create(
        submissionId,
        outsiderId,
        'comment',
        '越权评论',
        `ck-${randomUUID().slice(0, 12)}`,
        `req-${randomUUID()}`,
      ),
    ).rejects.toMatchObject(hidden);
    await expect(
      interactions.like(submissionId, outsiderId, true, `req-${randomUUID()}`),
    ).rejects.toMatchObject(hidden);
    await expect(
      lifecycle.changeStatus(
        submissionId,
        outsiderId,
        `del-${randomUUID().slice(0, 12)}`,
        'DELETE',
        {},
        `req-${randomUUID()}`,
      ),
    ).rejects.toMatchObject(hidden);
    await expect(
      lifecycle.changeStatus(
        unknownId,
        outsiderId,
        `del-${randomUUID().slice(0, 12)}`,
        'DELETE',
        {},
        `req-${randomUUID()}`,
      ),
    ).rejects.toMatchObject(hidden);
  });

  it('hides feedback tickets from strangers; staff detail requires platform role', async () => {
    await expect(feedback.detail(outsiderId, ticketId)).rejects.toMatchObject(hidden);
    await expect(feedback.detail(outsiderId, unknownId)).rejects.toMatchObject(hidden);
    await expect(
      staffFeedback.detail(outsiderId, ticketId, `req-${randomUUID()}`),
    ).rejects.toMatchObject(denied);
    await expect(
      staffFeedback.detail(outsiderId, unknownId, `req-${randomUUID()}`),
    ).rejects.toMatchObject(denied);
  });

  it('hides file metadata and access URLs from non-owners; forged file ids match', async () => {
    await expect(files.metadata(fileId, outsiderId)).rejects.toMatchObject(hidden);
    await expect(files.metadata(unknownId, outsiderId)).rejects.toMatchObject(hidden);
    await expect(
      files.access(fileId, outsiderId, FileAccessMode.PREVIEW, `req-${randomUUID()}`),
    ).rejects.toMatchObject(hidden);
    await expect(
      files.access(unknownId, outsiderId, FileAccessMode.PREVIEW, `req-${randomUUID()}`),
    ).rejects.toMatchObject(hidden);
  });
});
