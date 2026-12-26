import { isSubmissionWindowOpen } from '../activity/submission-window';
import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  ActivityStatus,
  ActivityType,
  GroupMemberStatus,
  GroupStatus,
  Prisma,
  SubmissionChangeType,
} from '@prisma/client';
import { withDeadlockRetry } from '../../common/db/with-deadlock-retry';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { FileService } from '../file/file.service';
import { normalizeLocation, presentLocation } from '../location/location.policy';
import { CreateCheckinDto } from './checkin.dto';
import { assertCheckinContent, type CheckinContentRule } from './checkin-content.policy';
import { assertMakeupTarget, isoWeekday } from '../makeup/makeup-date.policy';
import { DailyFactService } from '../statistics/daily-fact.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';

const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '活动不存在', HttpStatus.NOT_FOUND);
const conflict = () => new AppException(ErrorCode.CONFLICT, '打卡条件不满足', HttpStatus.CONFLICT);
const limitReached = () =>
  new AppException(
    ErrorCode.CHECKIN_DAILY_LIMIT_REACHED,
    '今日打卡次数已达上限',
    HttpStatus.CONFLICT,
  );

function dateParts(now: Date, timezone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
      .formatToParts(now)
      .map((item) => [item.type, item.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    weekday: parts.weekday,
  };
}

@Injectable()
export class CheckinService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: FileService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
    private readonly dailyFacts: DailyFactService = new DailyFactService(),
    @Optional() private readonly drafts?: ContentSafetyDraftService,
  ) {}

  private async result(id: string) {
    const row = await this.db.checkinSubmission.findUniqueOrThrow({
      where: { id },
      include: {
        versions: { where: { versionNo: 1 }, select: { id: true, bookId: true, bookTitle: true } },
      },
    });
    return {
      id: row.id,
      versionId: row.versions[0].id,
      targetDate: row.targetDate.toISOString().slice(0, 10),
      submittedAt: row.submittedAt,
      status: row.status,
      bookId: row.versions[0].bookId,
      bookTitle: row.versions[0].bookTitle,
    };
  }

  private async assertCanSubmitBeforeReview(
    activityId: string,
    userId: string,
    makeupRequestId?: string,
  ) {
    const activity = await this.db.activity.findUnique({
      where: { id: activityId },
      include: {
        rule: true,
        members: { where: { userId } },
        group: { include: { members: { where: { userId } } } },
      },
    });
    if (
      !activity ||
      activity.type !== ActivityType.CHECKIN ||
      (Boolean(activity.groupId) && !activity.planId) ||
      activity.creationKey === 'personal-reading-v1' ||
      (makeupRequestId
        ? activity.status !== ActivityStatus.PUBLISHED && activity.status !== ActivityStatus.ENDED
        : activity.status !== ActivityStatus.PUBLISHED) ||
      (!activity.group && activity.members[0]?.status !== 'ACTIVE') ||
      (activity.group &&
        (activity.group.status !== GroupStatus.ACTIVE ||
          activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
    )
      throw hidden();
    if (activity.group && !activity.openToMembers && activity.members[0]?.status !== 'ACTIVE')
      throw new AppException(
        ErrorCode.ACTIVITY_MEMBERSHIP_REQUIRED,
        '请先通过邀请加入本任务',
        HttpStatus.FORBIDDEN,
      );
    const now = new Date();
    if (!makeupRequestId && activity.endAt && now >= activity.endAt)
      throw new AppException(ErrorCode.CONFLICT, '打卡时间超出结束时间', HttpStatus.CONFLICT);
    if (!activity.rule || (!makeupRequestId && !isSubmissionWindowOpen(activity, now)))
      throw conflict();
    if (makeupRequestId) {
      const makeup = await this.db.makeupRequest.findUnique({ where: { id: makeupRequestId } });
      if (!makeup || makeup.userId !== userId || makeup.activityId !== activityId) throw hidden();
      if (makeup.status !== 'APPROVED') throw conflict();
      if (now >= makeup.expiresAt)
        throw new AppException(
          ErrorCode.MAKEUP_WINDOW_EXPIRED,
          '补卡窗口已结束',
          HttpStatus.CONFLICT,
        );
      assertMakeupTarget(activity, makeup.targetDate.toISOString().slice(0, 10), now);
    }
  }

  private async submissionDraft(userId: string, activityId: string, draftId: string) {
    if (!this.drafts) throw hidden();
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'CHECKIN_SUBMISSION' || draft.targetId !== activityId) throw hidden();
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      snapshot.activityId !== activityId ||
      typeof snapshot.creationKey !== 'string' ||
      !/^[A-Za-z0-9_-]{8,80}$/.test(snapshot.creationKey) ||
      (snapshot.makeupRequestId !== null &&
        snapshot.makeupRequestId !== undefined &&
        (typeof snapshot.makeupRequestId !== 'string' || !isUUID(snapshot.makeupRequestId)))
    )
      throw conflict();
    const body = plainToInstance(CreateCheckinDto, snapshot);
    if (validateSync(body).length || !body.title?.trim()) throw conflict();
    return {
      draft,
      body,
      key: snapshot.creationKey,
      makeupRequestId: snapshot.makeupRequestId,
    };
  }

  async updateSubmissionDraft(
    userId: string,
    activityId: string,
    draftId: string,
    body: CreateCheckinDto,
  ) {
    const original = await this.submissionDraft(userId, activityId, draftId);
    if (
      body.activityId !== activityId ||
      !body.title?.trim() ||
      (body.fileIds?.length && !body.batchId) ||
      validateSync(plainToInstance(CreateCheckinDto, body)).length
    )
      throw conflict();
    await this.assertCanSubmitBeforeReview(
      activityId,
      userId,
      original.makeupRequestId ?? undefined,
    );
    await this.drafts!.replaceCheckinSubmission(
      userId,
      draftId,
      activityId,
      original.draft.updatedAt,
      {
        ...body,
        creationKey: original.key,
        makeupRequestId: original.makeupRequestId ?? null,
      },
    );
    return this.drafts!.detail(userId, draftId);
  }

  async retrySubmissionDraft(
    userId: string,
    activityId: string,
    draftId: string,
    requestId: string,
  ) {
    const original = await this.submissionDraft(userId, activityId, draftId);
    return this.create(
      original.body,
      userId,
      original.key,
      requestId,
      original.makeupRequestId ?? undefined,
      {
        id: original.draft.id,
        updatedAt: original.draft.updatedAt,
        expiresAt: original.draft.expiresAt,
      },
    );
  }

  async location(id: string, userId: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw hidden();
    const submission = await this.db.checkinSubmission.findUnique({
      where: { id },
      include: {
        activity: {
          include: {
            rule: true,
            group: { include: { members: { where: { userId } } } },
            members: { where: { userId } },
          },
        },
        versions: { orderBy: { versionNo: 'desc' }, take: 1, include: { location: true } },
      },
    });
    if (!submission || submission.status !== 'VALID') throw hidden();
    if (
      await this.db.contentReport.findFirst({
        where: {
          submissionId: id,
          targetType: 'CHECKIN_SUBMISSION',
          status: 'RESOLVED',
          action: { in: ['HIDE', 'DELETE_SOFT'] },
        },
        select: { id: true },
      })
    )
      throw hidden();
    const activity = submission.activity;
    const own = submission.userId === userId;
    const active =
      activity.members[0]?.status === 'ACTIVE' &&
      (!activity.group ||
        (activity.group.status === 'ACTIVE' && activity.group.members[0]?.status === 'ACTIVE'));
    const activityOwner = activity.ownerId === userId && active;
    const canViewSubmission =
      own ||
      activityOwner ||
      (active && (Boolean(activity.group) || activity.rule?.allowViewOthers === true));
    const stored = submission.versions[0]?.location;
    if (!canViewSubmission || !stored) throw hidden();
    return presentLocation(
      {
        latitude: stored.latitude === null ? null : Number(stored.latitude),
        longitude: stored.longitude === null ? null : Number(stored.longitude),
        name: stored.name,
        address: stored.address,
        source: stored.source,
        accuracyMeters: stored.accuracyMeters === null ? null : Number(stored.accuracyMeters),
        capturedAt: stored.capturedAt,
      },
      { isOwner: own, isActivityOwner: activityOwner, canViewSubmission },
    );
  }

  async create(
    body: CreateCheckinDto,
    userId: string,
    key: string,
    requestId: string,
    makeupRequestId?: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (makeupRequestId) throw hidden();
    if (body.bookId) throw invalid('书籍阅读打卡已关闭');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw invalid('Idempotency-Key 无效');
    const fileIds = body.fileIds ?? [];
    if (fileIds.length && !body.batchId) throw invalid('附件须指定 batchId');
    const text = body.text?.trim() || null;
    const title = body.title?.trim();
    if (!title) throw invalid('请填写打卡标题');
    if ([...title].length > 40) throw invalid('标题最多 40 字');
    const location = body.location ? normalizeLocation(body.location) : null;
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          activityId: body.activityId,
          bookId: body.bookId ?? null,
          makeupRequestId: makeupRequestId ?? null,
          text,
          title,
          fileIds,
          batchId: body.batchId ?? null,
          location: location
            ? { ...location, capturedAt: location.capturedAt.toISOString() }
            : null,
        }),
      )
      .digest('hex');
    const existing = await this.db.checkinSubmission.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) throw conflict();
      if (retryDraft) {
        const consumed = await this.db.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='CHECKIN_SUBMISSION'
            AND target_id=${body.activityId}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      return this.result(existing.id);
    }
    await this.assertCanSubmitBeforeReview(body.activityId, userId, makeupRequestId);
    const draftContext = retryDraft
      ? undefined
      : {
          kind: 'CHECKIN_SUBMISSION' as const,
          targetId: body.activityId,
          requestKey: createHash('sha256').update(`CHECKIN_CREATE:${userId}:${key}`).digest('hex'),
          snapshot: { ...body, creationKey: key, makeupRequestId: makeupRequestId ?? null },
          noticeKind: 'CONTENT_SUBMISSION_NEEDS_EDIT' as const,
        };
    try {
      await this.safety.assertTextAllowed(userId, 3, title, draftContext);
      if (text) await this.safety.assertTextAllowed(userId, 3, text, draftContext);
      if (location?.name)
        await this.safety.assertTextAllowed(userId, 3, location.name, draftContext);
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    try {
      const id = await withDeadlockRetry(() =>
        this.db.$transaction(
          async (tx) => {
            // Keep rules and status stable against activity edits; distinct users
            // serialize only on their own daily rows.
            const rows = await tx.$queryRaw<
              Array<{ id: string }>
            >`SELECT id FROM activities WHERE id = ${body.activityId}::uuid FOR SHARE`;
            if (!rows[0]) throw hidden();
            const activity = await tx.activity.findUniqueOrThrow({
              where: { id: body.activityId },
              include: {
                rule: true,
                members: { where: { userId } },
                group: { include: { members: { where: { userId } } } },
              },
            });
            if (
              activity.type !== ActivityType.CHECKIN ||
              (Boolean(activity.groupId) && !activity.planId) ||
              activity.creationKey === 'personal-reading-v1' ||
              (makeupRequestId
                ? activity.status !== ActivityStatus.PUBLISHED &&
                  activity.status !== ActivityStatus.ENDED
                : activity.status !== ActivityStatus.PUBLISHED) ||
              (!activity.group && activity.members[0]?.status !== 'ACTIVE') ||
              (activity.group &&
                (activity.group.status !== GroupStatus.ACTIVE ||
                  activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
            )
              throw hidden();
            if (
              activity.group &&
              !activity.openToMembers &&
              activity.members[0]?.status !== 'ACTIVE'
            )
              throw new AppException(
                ErrorCode.ACTIVITY_MEMBERSHIP_REQUIRED,
                '请先通过邀请加入本任务',
                HttpStatus.FORBIDDEN,
              );
            const now = new Date();
            if (!makeupRequestId && activity.endAt && now >= activity.endAt)
              throw new AppException(
                ErrorCode.CONFLICT,
                '打卡时间超出结束时间',
                HttpStatus.CONFLICT,
              );
            if ((!makeupRequestId && !isSubmissionWindowOpen(activity, now)) || !activity.rule)
              throw conflict();
            let makeup: Awaited<ReturnType<typeof tx.makeupRequest.findUnique>> = null;
            if (makeupRequestId) {
              await tx.$queryRaw`SELECT id FROM makeup_requests WHERE id = ${makeupRequestId}::uuid FOR UPDATE`;
              makeup = await tx.makeupRequest.findUnique({ where: { id: makeupRequestId } });
              if (!makeup || makeup.userId !== userId || makeup.activityId !== activity.id)
                throw hidden();
              if (makeup.status !== 'APPROVED') throw conflict();
              if (now >= makeup.expiresAt)
                throw new AppException(
                  ErrorCode.MAKEUP_WINDOW_EXPIRED,
                  '补卡窗口已结束',
                  HttpStatus.CONFLICT,
                );
              assertMakeupTarget(activity, makeup.targetDate.toISOString().slice(0, 10), now);
            }
            const business = makeup
              ? {
                  ...dateParts(now, activity.timezone),
                  date: makeup.targetDate.toISOString().slice(0, 10),
                }
              : dateParts(now, activity.timezone);
            const rule = activity.rule;
            if (rule.frequencyType === 'CUSTOM' && !rule.customDates.includes(business.date))
              throw conflict();
            if (rule.frequencyType === 'WEEKLY') {
              const isoDay = isoWeekday(business.date);
              if (!rule.weekdays.includes(isoDay)) throw conflict();
            }
            if (
              !makeup &&
              rule.dailyStartTime &&
              (business.time < rule.dailyStartTime ||
                business.time > (rule.dailyEndTime ?? '23:59'))
            )
              throw conflict();
            const content = rule.contentRule as unknown as CheckinContentRule;
            if (body.bookId)
              throw new AppException(
                ErrorCode.VALIDATION_FAILED,
                '书籍阅读打卡已关闭',
                HttpStatus.BAD_REQUEST,
              );
            if (fileIds.length)
              await this.files.assertBindable(tx, fileIds, activity.id, userId, body.batchId!);
            const fileRows = fileIds.length
              ? await tx.file.findMany({
                  where: { id: { in: fileIds } },
                  select: { id: true, category: true, audioDurationMs: true },
                })
              : [];
            assertCheckinContent(content, text, Boolean(location), fileRows);
            // Open-mode first legal action: idempotently create or restore ACTIVE membership.
            // Concurrent first submissions by the same user serialize on the
            // membership unique key; the daily row lock guards the quota below.
            if (activity.group && activity.members[0]?.status !== 'ACTIVE') {
              await tx.activityMember.upsert({
                where: { activityId_userId: { activityId: activity.id, userId } },
                create: { activityId: activity.id, userId, status: 'ACTIVE', joinedAt: now },
                update: { status: 'ACTIVE', joinedAt: now },
              });
            }
            await tx.$executeRaw`
          INSERT INTO user_activity_daily_stats (activity_id, user_id, stat_date)
          VALUES (${activity.id}::uuid, ${userId}::uuid, ${business.date}::date)
          ON CONFLICT (activity_id, user_id, stat_date) DO NOTHING
        `;
            const dailyRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM user_activity_daily_stats
          WHERE activity_id = ${activity.id}::uuid AND user_id = ${userId}::uuid
            AND stat_date = ${business.date}::date
          FOR UPDATE
        `;
            const duplicate = await tx.checkinSubmission.findUnique({
              where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
            });
            if (duplicate) {
              if (duplicate.requestHash !== requestHash) throw conflict();
              return duplicate.id;
            }
            const raw = await tx.$queryRaw<
              Array<{ count: bigint; first: Date | null; last: Date | null }>
            >`
          SELECT COUNT(*) AS count, MIN(submitted_at) AS first, MAX(submitted_at) AS last
          FROM checkin_submissions
          WHERE activity_id = ${activity.id}::uuid AND user_id = ${userId}::uuid
            AND target_date = ${business.date}::date AND status = 'VALID'::"SubmissionStatus"
        `;
            const used = Number(raw[0].count);
            if (used >= rule.dailySubmissionLimit) throw limitReached();
            if (retryDraft) {
              const consumed = await tx.$executeRaw`
                DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
                  AND user_id=${userId}::uuid AND kind='CHECKIN_SUBMISSION'
                  AND target_id=${body.activityId}::uuid AND updated_at=${retryDraft.updatedAt}
                  AND expires_at>CURRENT_TIMESTAMP`;
              if (consumed !== 1) throw conflict();
            }
            const submission = await tx.checkinSubmission.create({
              data: {
                activityId: activity.id,
                userId,
                targetDate: new Date(`${business.date}T00:00:00.000Z`),
                submittedAt: now,
                idempotencyKey: key,
                requestHash,
              },
            });
            if (makeup) {
              await tx.makeupRequest.update({
                where: { id: makeup.id },
                data: { status: 'COMPLETED' },
              });
              await tx.makeupRecord.create({
                data: {
                  requestId: makeup.id,
                  submissionId: submission.id,
                  targetDate: makeup.targetDate,
                  actualSubmittedAt: now,
                  countForStreak: makeup.countForStreak,
                  countForLeaderboard: makeup.countForLeaderboard,
                },
              });
            }
            const version = await tx.checkinSubmissionVersion.create({
              data: {
                submissionId: submission.id,
                versionNo: 1,
                contentText: text,
                title,
                bookId: null,
                bookTitle: null,
                changeType: SubmissionChangeType.CREATE,
                createdBy: userId,
              },
            });
            if (fileIds.length) {
              await tx.submissionFile.createMany({
                data: fileIds.map((fileId, position) => ({
                  submissionVersionId: version.id,
                  fileId,
                  position,
                })),
              });
              const updated = await tx.file.updateMany({
                where: { id: { in: fileIds }, status: 'UPLOADED' },
                data: { status: 'BOUND' },
              });
              if (updated.count !== fileIds.length) throw conflict();
            }
            if (location)
              await tx.submissionLocation.create({
                data: {
                  submissionVersionId: version.id,
                  latitude: new Prisma.Decimal(location.latitude),
                  longitude: new Prisma.Decimal(location.longitude),
                  name: location.name,
                  address: location.address,
                  source: location.source,
                  accuracyMeters:
                    location.accuracyMeters === null
                      ? null
                      : new Prisma.Decimal(location.accuracyMeters),
                  capturedAt: location.capturedAt,
                },
              });
            await this.audit.write(
              {
                actorId: userId,
                action: 'CHECKIN_SUBMITTED',
                targetType: 'CheckinSubmission',
                targetId: submission.id,
                requestId,
              },
              tx,
            );
            await this.outbox.enqueue(
              {
                aggregateType: 'CheckinSubmission',
                aggregateId: submission.id,
                eventType: 'Checkin.Submitted',
                version: 1,
                requestId,
                payload: {
                  submissionId: submission.id,
                  activityId: activity.id,
                  userId,
                  targetDate: business.date,
                  versionId: version.id,
                  ...(fileRows.some((file) => file.category === 'AUDIO')
                    ? {
                        audioFileIds: fileIds.filter((id) =>
                          fileRows.some((file) => file.id === id && file.category === 'AUDIO'),
                        ),
                        audioDurationMs: fileRows
                          .filter((file) => file.category === 'AUDIO')
                          .reduce((sum, file) => sum + (file.audioDurationMs ?? 0), 0),
                      }
                    : {}),
                  ...(makeup ? { source: 'MAKEUP', makeupRequestId: makeup.id } : {}),
                },
              },
              tx,
            );
            if (makeup)
              await this.outbox.enqueue(
                {
                  aggregateType: 'MakeupRequest',
                  aggregateId: makeup.id,
                  eventType: 'Makeup.Completed',
                  version: 1,
                  requestId,
                  payload: {
                    requestId: makeup.id,
                    submissionId: submission.id,
                    activityId: activity.id,
                    userId,
                    targetDate: business.date,
                    actualSubmittedAt: now.toISOString(),
                    countForStreak: makeup.countForStreak,
                    countForLeaderboard: makeup.countForLeaderboard,
                  },
                },
                tx,
              );
            await tx.userActivityDailyStat.update({
              where: { id: dailyRows[0].id },
              data: {
                required: true,
                completed: true,
                validSubmissionCount: used + 1,
                firstSubmittedAt: raw[0].first ?? now,
                lastSubmittedAt: now,
              },
            });
            await this.dailyFacts.sync(
              tx,
              activity.id,
              userId,
              new Date(`${business.date}T00:00:00.000Z`),
            );
            return submission.id;
          },
          { maxWait: 10_000 },
        ),
      );
      return this.result(id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.db.checkinSubmission.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
        });
        if (duplicate && duplicate.requestHash === requestHash) return this.result(duplicate.id);
        throw conflict();
      }
      throw error;
    }
  }
}
