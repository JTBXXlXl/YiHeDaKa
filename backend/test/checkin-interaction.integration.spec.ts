import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { ContentReportService } from '../src/modules/checkin/content-report.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import {
  ReportAction,
  ReportDecision,
  ReportReason,
  ReportTarget,
} from '../src/modules/checkin/content-report.dto';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileService } from '../src/modules/file/file.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M13-BE-03 interaction persistence', () => {
  const db = new PrismaClient();
  const prisma = db as unknown as PrismaService;
  const inbox = new InboxService(prisma);
  const audit = new AuditService(prisma);
  const files = {
    assertBindable: jest.fn().mockResolvedValue(undefined),
  } as unknown as FileService;
  const service = new CheckinInteractionService(prisma, audit, inbox, files, {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
  const feed = new CheckinFeedService(prisma, {
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter);
  const lifecycle = new CheckinLifecycleService(
    prisma,
    {} as FileService,
    audit,
    new OutboxService(prisma),
    allowContentSafety,
  );
  const reports = new ContentReportService(prisma, audit, service, inbox, lifecycle, {
    assertTextAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as ContentSafetyService);
  const history = new CheckinHistoryService(prisma);
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const submissionId = randomUUID();

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: ownerId, openid: `interaction-${ownerId}` },
        { id: outsiderId, openid: `interaction-${outsiderId}` },
      ],
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: '互动测试',
        startAt: new Date(Date.now() - 86400000),
        status: 'PUBLISHED',
        members: { create: { userId: ownerId, role: 'OWNER', status: 'ACTIVE' } },
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 1,
            contentRule: {
              text: { enabled: true, required: false, maxLength: 5000 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
    await db.checkinSubmission.create({
      data: {
        id: submissionId,
        activityId,
        userId: ownerId,
        targetDate: new Date('2026-11-18T00:00:00Z'),
        submittedAt: new Date(),
        idempotencyKey: `interaction-${randomUUID()}`,
        requestHash: 'a'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '测试',
            contentText: '测试',
            changeType: 'CREATE',
            createdBy: ownerId,
          },
        },
      },
    });
  });

  afterAll(async () => {
    await db.$executeRaw`DELETE FROM inbox_messages WHERE submission_id=${submissionId}::uuid OR user_id IN (${ownerId}::uuid,${outsiderId}::uuid)`;
    await db.contentReport.deleteMany({ where: { submissionId } });
    await db.$executeRaw`DELETE FROM checkin_likes WHERE submission_id=${submissionId}::uuid`;
    await db.$executeRaw`DELETE FROM checkin_comments WHERE submission_id=${submissionId}::uuid AND root_id IS NOT NULL`;
    await db.$executeRaw`DELETE FROM checkin_comments WHERE submission_id=${submissionId}::uuid`;
    await db.$executeRaw`DELETE FROM checkin_reviews WHERE submission_id=${submissionId}::uuid`;
    await db.auditLog.deleteMany({ where: { targetId: { in: [submissionId] } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, outsiderId] } } });
    await db.checkinSubmissionVersion.deleteMany({ where: { submissionId } });
    await db.checkinSubmission.delete({ where: { id: submissionId } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.delete({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, outsiderId] } } });
    await db.$disconnect();
  });

  it('deduplicates comment, reply and like summary messages and checks inbox ownership', async () => {
    await db.activityMember.create({
      data: { activityId, userId: outsiderId, status: 'ACTIVE', role: 'PARTICIPANT' },
    });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    const key = `inbox-${randomUUID()}`;
    try {
      const comment = await service.create(
        submissionId,
        outsiderId,
        'comment',
        '给作者留言',
        key,
        'req-inbox-comment',
      );
      await service.create(
        submissionId,
        outsiderId,
        'comment',
        '给作者留言',
        key,
        'req-inbox-retry',
      );
      expect(
        (await inbox.list(ownerId, 1, 20)).items.filter(
          (item) => item.kind === 'COMMENT' && item.targetId === comment.id,
        ),
      ).toHaveLength(1);
      const reply = await service.create(
        submissionId,
        ownerId,
        'comment',
        '回复留言',
        `reply-${randomUUID()}`,
        'req-inbox-reply',
        comment.id,
      );
      expect(
        (await inbox.list(outsiderId, 1, 20)).items.some(
          (item) => item.kind === 'REPLY' && item.targetId === reply.id,
        ),
      ).toBe(true);
      await service.like(submissionId, outsiderId, true, 'req-inbox-like');
      await service.like(submissionId, outsiderId, true, 'req-inbox-like-retry');
      const messages = (await inbox.list(ownerId, 1, 20)).items;
      expect(messages.filter((item) => item.kind === 'LIKE_SUMMARY')).toHaveLength(1);
      expect(messages.find((item) => item.kind === 'LIKE_SUMMARY')?.itemCount).toBe(1);
      await expect(inbox.read(outsiderId, messages[0].id)).rejects.toMatchObject({ status: 404 });
      expect((await inbox.read(ownerId, messages[0].id)).readAt).toBeTruthy();
      await service.like(submissionId, outsiderId, false, 'req-inbox-unlike');
      expect(
        (await inbox.list(ownerId, 1, 20)).items.some((item) => item.kind === 'LIKE_SUMMARY'),
      ).toBe(false);
    } finally {
      await db.$executeRaw`DELETE FROM inbox_messages WHERE submission_id=${submissionId}::uuid`;
      await db.checkinLike.deleteMany({ where: { submissionId, userId: outsiderId } });
      await db.checkinComment.deleteMany({
        where: { submissionId, authorId: ownerId, rootId: { not: null } },
      });
      await db.checkinComment.deleteMany({ where: { submissionId, authorId: outsiderId } });
      await db.activityMember.deleteMany({ where: { activityId, userId: outsiderId } });
      await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    }
  });

  it('reports a comment, rejects duplicate and concurrent review, and screens its body', async () => {
    await db.activityMember.create({
      data: { activityId, userId: outsiderId, status: 'ACTIVE', role: 'PARTICIPANT' },
    });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    const comment = await service.create(
      submissionId,
      ownerId,
      'comment',
      '敏感正文',
      `report-${randomUUID()}`,
      'req-report-comment',
    );
    try {
      const body = {
        targetType: ReportTarget.CHECKIN_COMMENT,
        targetId: comment.id,
        reason: ReportReason.ABUSE,
      };
      const report = await reports.create(outsiderId, body, 'req-report-create');
      await expect(reports.create(outsiderId, body, 'req-report-duplicate')).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        reports.review(
          report.id,
          outsiderId,
          { status: ReportDecision.RESOLVED, action: ReportAction.HIDE },
          'req-unauthorized',
        ),
      ).rejects.toMatchObject({ status: 404 });
      const reviewed = await reports.review(
        report.id,
        ownerId,
        { status: ReportDecision.RESOLVED, action: ReportAction.HIDE },
        'req-hide',
      );
      expect(reviewed?.status).toBe('RESOLVED');
      await expect(
        reports.review(
          report.id,
          ownerId,
          { status: ReportDecision.REJECTED, action: ReportAction.NO_ACTION },
          'req-again',
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await service.detail(submissionId, outsiderId)).comments.find(
          (item) => item.id === comment.id,
        )?.content,
      ).toBe('已屏蔽');
      expect(
        (await service.listComments(submissionId, outsiderId, 1, 20)).items.find(
          (item) => item.id === comment.id,
        )?.content,
      ).toBe('已屏蔽');
      expect((await reports.mine(outsiderId))[0].id).toBe(report.id);
      expect(
        (await inbox.list(outsiderId, 1, 20)).items.some((item) => item.kind === 'REPORT_RESULT'),
      ).toBe(true);
    } finally {
      await db.contentReport.deleteMany({ where: { targetId: comment.id } });
      await db.checkinComment.delete({ where: { id: comment.id } });
      await db.activityMember.deleteMany({ where: { activityId, userId: outsiderId } });
      await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    }
  });

  it('screens a reported submission from feed, history and interaction for other members', async () => {
    await db.activityMember.create({
      data: { activityId, userId: outsiderId, status: 'ACTIVE', role: 'PARTICIPANT' },
    });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    try {
      const report = await reports.create(
        outsiderId,
        {
          targetType: ReportTarget.CHECKIN_SUBMISSION,
          targetId: submissionId,
          reason: ReportReason.SPAM,
        },
        'req-report-entry',
      );
      await reports.review(
        report.id,
        ownerId,
        { status: ReportDecision.RESOLVED, action: ReportAction.HIDE },
        'req-hide-entry',
      );
      expect(
        (await feed.list(activityId, outsiderId, { page: 1, pageSize: 20 }, false)).items,
      ).toHaveLength(0);
      await expect(history.detail(outsiderId, submissionId)).rejects.toMatchObject({ status: 404 });
      await expect(service.detail(submissionId, outsiderId)).rejects.toMatchObject({ status: 404 });
      expect(
        (await feed.list(activityId, ownerId, { page: 1, pageSize: 20 }, false)).items[0].title,
      ).toBe('已屏蔽');
    } finally {
      await db.contentReport.deleteMany({
        where: { submissionId, targetType: ReportTarget.CHECKIN_SUBMISSION },
      });
      await db.activityMember.deleteMany({ where: { activityId, userId: outsiderId } });
      await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    }
  });

  it('soft-deletes a reported checkin via lifecycle, stats and Outbox', async () => {
    const targetId = randomUUID();
    const targetDate = new Date('2026-11-17T00:00:00Z');
    await db.checkinSubmission.create({
      data: {
        id: targetId,
        activityId,
        userId: ownerId,
        targetDate,
        submittedAt: new Date(),
        idempotencyKey: `delete-soft-${randomUUID()}`,
        requestHash: 'b'.repeat(64),
        versions: {
          create: {
            versionNo: 1,
            title: '待删',
            contentText: '待删正文',
            changeType: 'CREATE',
            createdBy: ownerId,
          },
        },
      },
    });
    await db.activityMember.create({
      data: { activityId, userId: outsiderId, status: 'ACTIVE', role: 'PARTICIPANT' },
    });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    try {
      const report = await reports.create(
        outsiderId,
        {
          targetType: ReportTarget.CHECKIN_SUBMISSION,
          targetId,
          reason: ReportReason.ILLEGAL,
        },
        'req-report-delete',
      );
      await reports.review(
        report.id,
        ownerId,
        {
          status: ReportDecision.RESOLVED,
          action: ReportAction.DELETE_SOFT,
          resolution: '违规删除',
        },
        'req-delete-soft',
      );
      const row = await db.checkinSubmission.findUnique({ where: { id: targetId } });
      expect(row?.status).toBe('DELETED');
      expect(row?.deletedBy).toBe(ownerId);
      expect(row?.deleteReason).toBe('违规删除');
      expect(
        (await feed.list(activityId, outsiderId, { page: 1, pageSize: 20 }, false)).items.some(
          (item) => item.id === targetId,
        ),
      ).toBe(false);
      await expect(history.detail(outsiderId, targetId)).rejects.toMatchObject({ status: 404 });
      const daily = await db.userActivityDailyStat.findUnique({
        where: {
          activityId_userId_statDate: {
            activityId,
            userId: ownerId,
            statDate: targetDate,
          },
        },
      });
      expect(daily?.validSubmissionCount).toBe(0);
      expect(daily?.completed).toBe(false);
      const event = await db.outboxEvent.findFirst({
        where: {
          aggregateId: targetId,
          eventType: 'Checkin.Deleted',
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(event).toBeTruthy();
      expect(event?.payload).toMatchObject({ source: 'CONTENT_REPORT' });
      expect(
        await db.checkinStatusAudit.count({
          where: { submissionId: targetId, toStatus: 'DELETED', actorId: ownerId },
        }),
      ).toBe(1);
    } finally {
      await db.outboxEvent.deleteMany({ where: { aggregateId: targetId } });
      await db.checkinStatusAudit.deleteMany({ where: { submissionId: targetId } });
      await db.auditLog.deleteMany({ where: { targetId } });
      await db.contentReport.deleteMany({ where: { targetId } });
      await db.userActivityDailyStat.deleteMany({
        where: { activityId, userId: ownerId, statDate: targetDate },
      });
      await db.checkinSubmissionVersion.deleteMany({ where: { submissionId: targetId } });
      await db.checkinSubmission.delete({ where: { id: targetId } });
      await db.activityMember.deleteMany({ where: { activityId, userId: outsiderId } });
      await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    }
  });

  it('sets likes idempotently, creates one comment per key, and soft-deletes it', async () => {
    expect((await service.like(submissionId, ownerId, true, 'req-like')).likeCount).toBe(1);
    expect((await service.like(submissionId, ownerId, true, 'req-like')).likeCount).toBe(1);
    const key = `comment-${randomUUID()}`;
    const comment = await service.create(
      submissionId,
      ownerId,
      'comment',
      '  第一条  ',
      key,
      'req-comment',
    );
    expect(
      (await service.create(submissionId, ownerId, 'comment', '第一条', key, 'req-retry')).id,
    ).toBe(comment.id);
    await expect(
      service.create(submissionId, ownerId, 'comment', '另一条', key, 'req-conflict'),
    ).rejects.toMatchObject({ status: 409 });
    expect((await service.detail(submissionId, ownerId)).commentCount).toBe(1);
    await service.remove(submissionId, comment.id, ownerId, 'comment', '审核', 'req-delete');
    expect((await service.detail(submissionId, ownerId)).commentCount).toBe(0);
    expect((await service.like(submissionId, ownerId, false, 'req-unlike')).likeCount).toBe(0);
  });

  it('keeps one like under concurrent retries and agrees with feed and detail counts', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        service.like(submissionId, ownerId, true, `req-parallel-${index}`),
      ),
    );
    expect(attempts.every((result) => result.liked)).toBe(true);
    expect(await db.checkinLike.count({ where: { submissionId } })).toBe(1);
    expect((await service.detail(submissionId, ownerId)).likeCount).toBe(1);
    expect(
      (await feed.list(activityId, ownerId, { page: 1, pageSize: 20 }, false)).items.find(
        (item) => item.id === submissionId,
      )?.likeCount,
    ).toBe(1);
    expect((await service.like(submissionId, ownerId, false, 'req-remove')).likeCount).toBe(0);
    expect((await service.like(submissionId, ownerId, false, 'req-remove-retry')).likeCount).toBe(
      0,
    );
    expect(await db.checkinLike.count({ where: { submissionId } })).toBe(0);
    expect((await service.detail(submissionId, ownerId)).likedByMe).toBe(false);
  });

  it('rejects invisible actors and invalid comments', async () => {
    await expect(service.like(submissionId, outsiderId, true, 'req-outside')).rejects.toMatchObject(
      { status: 404 },
    );
    await expect(
      service.create(submissionId, ownerId, 'comment', ' ', `empty-${randomUUID()}`, 'req-empty'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.create(
        submissionId,
        ownerId,
        'review',
        '点评',
        `review-${randomUUID()}`,
        'req-review',
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('allows group management reviews and circle member visibility', async () => {
    const groupId = randomUUID();
    const otherGroupId = randomUUID();
    const crossCircleId = randomUUID();
    const taskId = randomUUID();
    const entryId = randomUUID();
    try {
      await db.user.create({ data: { id: crossCircleId, openid: `interaction-${crossCircleId}` } });
      await db.group.create({
        data: {
          id: otherGroupId,
          ownerId: crossCircleId,
          name: '其他圈',
          members: { create: { userId: crossCircleId, role: 'OWNER' } },
        },
      });
      await db.group.create({
        data: {
          id: groupId,
          ownerId,
          name: '互动测试圈',
          members: {
            create: [
              { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
              { userId: outsiderId, role: 'MEMBER', status: 'ACTIVE' },
            ],
          },
        },
      });
      await db.activity.create({
        data: {
          id: taskId,
          ownerId,
          groupId,
          type: 'CHECKIN',
          title: '群任务',
          startAt: new Date(Date.now() - 86400000),
          status: 'PUBLISHED',
          rule: {
            create: {
              frequencyType: 'DAILY',
              dailySubmissionLimit: 1,
              contentRule: {
                text: { enabled: true, required: false, maxLength: 5000 },
                minimumContentTypes: 1,
              },
            },
          },
        },
      });
      await db.checkinSubmission.create({
        data: {
          id: entryId,
          activityId: taskId,
          userId: ownerId,
          targetDate: new Date('2026-11-18T00:00:00Z'),
          submittedAt: new Date(),
          idempotencyKey: `group-interaction-${randomUUID()}`,
          requestHash: 'b'.repeat(64),
          versions: {
            create: {
              versionNo: 1,
              title: '群打卡',
              contentText: '内容',
              changeType: 'CREATE',
              createdBy: ownerId,
            },
          },
        },
      });
      const review = await service.create(
        entryId,
        ownerId,
        'review',
        '点评',
        `review-${randomUUID()}`,
        'req-review',
      );
      expect((await service.detail(entryId, ownerId)).reviews[0].id).toBe(review.id);
      await db.activity.update({ where: { id: taskId }, data: { interactionEnabled: false } });
      const reviewWhileClosed = await service.create(
        entryId,
        ownerId,
        'review',
        '关闭后点评',
        `review-${randomUUID()}`,
        'req-review-closed',
      );
      expect(reviewWhileClosed.id).toBeTruthy();
      await expect(
        service.create(
          entryId,
          ownerId,
          'comment',
          '关闭后评论',
          `comment-${randomUUID()}`,
          'req-comment-closed',
        ),
      ).rejects.toMatchObject({ status: 403 });
      await db.activity.update({ where: { id: taskId }, data: { interactionEnabled: true } });
      await expect(service.detail(entryId, crossCircleId)).rejects.toMatchObject({ status: 404 });
      await expect(
        feed.list(taskId, crossCircleId, { page: 1, pageSize: 20 }, false),
      ).rejects.toMatchObject({ status: 404 });
      expect((await service.detail(entryId, outsiderId)).reviews.map((item) => item.id)).toContain(
        review.id,
      );
      await db.activityRule.update({
        where: { activityId: taskId },
        data: { allowViewOthers: true },
      });
      expect((await service.detail(entryId, outsiderId)).reviews.map((item) => item.id)).toContain(
        review.id,
      );
      await expect(
        service.create(entryId, outsiderId, 'review', '越权', `review-${randomUUID()}`, 'req-deny'),
      ).rejects.toMatchObject({ status: 404 });
      await service.remove(entryId, review.id, ownerId, 'review', '撤回', 'req-withdraw');
      await service.remove(
        entryId,
        reviewWhileClosed.id,
        ownerId,
        'review',
        '撤回',
        'req-withdraw-closed',
      );
      expect((await service.detail(entryId, ownerId)).reviews).toHaveLength(0);
      await db.checkinSubmission.update({
        where: { id: entryId },
        data: { status: 'DELETED', deletedAt: new Date(), deletedBy: ownerId },
      });
      await expect(service.like(entryId, ownerId, true, 'req-deleted')).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        service.create(
          entryId,
          ownerId,
          'comment',
          '删后评论',
          `deleted-${randomUUID()}`,
          'req-deleted',
        ),
      ).rejects.toMatchObject({ status: 404 });
      await db.checkinSubmission.update({
        where: { id: entryId },
        data: { status: 'VALID', deletedAt: null, deletedBy: null },
      });
      expect((await service.like(entryId, ownerId, true, 'req-restored')).likeCount).toBe(1);
      await db.checkinSubmission.update({ where: { id: entryId }, data: { status: 'VOIDED' } });
      await expect(service.detail(entryId, ownerId)).rejects.toMatchObject({ status: 404 });
      await db.checkinSubmission.update({ where: { id: entryId }, data: { status: 'VALID' } });
      await db.groupMember.update({
        where: { groupId_userId: { groupId, userId: outsiderId } },
        data: { status: 'LEFT', leftAt: new Date() },
      });
      await expect(service.detail(entryId, outsiderId)).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.$executeRaw`DELETE FROM checkin_likes WHERE submission_id=${entryId}::uuid`;
      await db.$executeRaw`DELETE FROM checkin_reviews WHERE submission_id=${entryId}::uuid`;
      await db.auditLog.deleteMany({ where: { actorId: ownerId, targetType: 'CheckinReview' } });
      await db.checkinSubmissionVersion.deleteMany({ where: { submissionId: entryId } });
      await db.checkinSubmission.deleteMany({ where: { id: entryId } });
      await db.activityRule.deleteMany({ where: { activityId: taskId } });
      await db.activity.deleteMany({ where: { id: taskId } });
      await db.groupMember.deleteMany({ where: { groupId } });
      await db.group.deleteMany({ where: { id: groupId } });
      await db.groupMember.deleteMany({ where: { groupId: otherGroupId } });
      await db.group.deleteMany({ where: { id: otherGroupId } });
      await db.user.deleteMany({ where: { id: crossCircleId } });
    }
  });
  it('keeps replies to two levels and makes interaction read-only when disabled', async () => {
    const root = await service.create(
      submissionId,
      ownerId,
      'comment',
      '顶级',
      `root-${randomUUID()}`,
      'req-root',
    );
    const reply = await service.create(
      submissionId,
      ownerId,
      'comment',
      '回复',
      `reply-${randomUUID()}`,
      'req-reply',
      root.id,
    );
    const nested = await service.create(
      submissionId,
      ownerId,
      'comment',
      '回复的回复',
      `nested-${randomUUID()}`,
      'req-nested',
      reply.id,
    );
    expect(reply).toMatchObject({ parentId: root.id, rootId: root.id });
    expect(nested).toMatchObject({ parentId: root.id, rootId: root.id });
    expect(await service.listComments(submissionId, ownerId, 1, 2)).toMatchObject({
      total: 3,
      page: 1,
      pageSize: 2,
    });
    await db.activity.update({ where: { id: activityId }, data: { interactionEnabled: false } });
    await expect(
      service.like(submissionId, ownerId, true, 'req-closed-like'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.create(
        submissionId,
        ownerId,
        'comment',
        '新评论',
        `closed-${randomUUID()}`,
        'req-closed',
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.create(
        submissionId,
        ownerId,
        'comment',
        '新回复',
        `closed-${randomUUID()}`,
        'req-closed-reply',
        root.id,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect((await service.detail(submissionId, ownerId)).commentCount).toBe(3);
    await service.remove(submissionId, root.id, ownerId, 'comment', undefined, 'req-root-delete');
    expect((await service.detail(submissionId, ownerId)).commentCount).toBe(0);
  });
});
