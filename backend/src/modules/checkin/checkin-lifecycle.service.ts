import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { Prisma, SubmissionChangeType, SubmissionStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { withDeadlockRetry } from '../../common/db/with-deadlock-retry';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { FileService } from '../file/file.service';
import { normalizeLocation } from '../location/location.policy';
import { assertCheckinContent, type CheckinContentRule } from './checkin-content.policy';
import { EditCheckinDto, type CheckinReasonDto } from './checkin.dto';
import { DailyFactService } from '../statistics/daily-fact.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '记录不存在', HttpStatus.NOT_FOUND);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '记录状态或操作冲突', HttpStatus.CONFLICT);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '操作参数无效', HttpStatus.BAD_REQUEST);
const dailyLimit = () =>
  new AppException(ErrorCode.CHECKIN_DAILY_LIMIT_REACHED, '原业务日已达上限', HttpStatus.CONFLICT);
const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const DAY_MS = 86_400_000;

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stable(item)]),
    );
  return value;
}

type Operation = 'EDIT' | 'DELETE' | 'RESTORE' | 'VOID';

@Injectable()
export class CheckinLifecycleService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: FileService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
    private readonly dailyFacts: DailyFactService = new DailyFactService(),
    @Optional() private readonly drafts?: ContentSafetyDraftService,
  ) {}

  private fingerprint(id: string, operation: Operation, body: unknown) {
    return createHash('sha256')
      .update(JSON.stringify(stable({ id, operation, body })))
      .digest('hex');
  }

  private response(id: string, operation: Operation, versionId: string | null) {
    return {
      id,
      operation,
      versionId,
      status:
        operation === 'DELETE'
          ? SubmissionStatus.DELETED
          : operation === 'VOID'
            ? SubmissionStatus.VOIDED
            : SubmissionStatus.VALID,
    };
  }

  private async replay(
    actorId: string,
    key: string,
    id: string,
    operation: Operation,
    hash: string,
  ) {
    const previous = await this.db.checkinOperation.findUnique({
      where: { actorId_requestKey: { actorId, requestKey: key } },
    });
    if (!previous) return null;
    if (
      previous.submissionId !== id ||
      previous.operation !== operation ||
      previous.requestHash !== hash
    )
      throw conflict();
    return this.response(id, operation, previous.versionId);
  }

  private async assertCanChange(id: string, actorId: string, operation: Operation) {
    const row = await this.db.checkinSubmission.findUnique({
      where: { id },
      select: {
        userId: true,
        status: true,
        submittedAt: true,
        deletedAt: true,
        activity: { select: { ownerId: true } },
      },
    });
    if (!row || (operation === 'VOID' ? row.activity.ownerId !== actorId : row.userId !== actorId))
      throw hidden();
    if (operation === 'EDIT' && Date.now() > row.submittedAt.getTime() + DAY_MS) throw conflict();
    if (operation === 'RESTORE') {
      if (
        row.status !== SubmissionStatus.DELETED ||
        !row.deletedAt ||
        Date.now() > row.deletedAt.getTime() + 7 * DAY_MS
      )
        throw conflict();
    } else if (row.status !== SubmissionStatus.VALID) throw conflict();
  }

  private async locked(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM checkin_submissions WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.checkinSubmission.findUnique({
      where: { id },
      include: {
        activity: { include: { rule: true } },
        versions: {
          orderBy: { versionNo: 'desc' },
          take: 1,
          include: { files: true, location: true },
        },
      },
    });
  }

  private async operation(
    tx: Prisma.TransactionClient,
    id: string,
    actorId: string,
    key: string,
    hash: string,
    operation: Operation,
    versionId: string | null,
  ) {
    await tx.checkinOperation.create({
      data: { submissionId: id, actorId, requestKey: key, requestHash: hash, operation, versionId },
    });
  }

  private async event(
    tx: Prisma.TransactionClient,
    id: string,
    eventType: string,
    actorId: string,
    requestId: string,
    payload: Prisma.InputJsonObject = {},
  ) {
    await this.outbox.enqueue(
      {
        aggregateType: 'CheckinSubmission',
        aggregateId: id,
        eventType,
        version: 1,
        requestId,
        payload: { submissionId: id, actorId, ...payload },
      },
      tx,
    );
  }

  async edit(
    id: string,
    actorId: string,
    key: string,
    body: EditCheckinDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!KEY.test(key)) throw invalid();
    const hash = this.fingerprint(id, 'EDIT', body);
    const replay = await this.replay(actorId, key, id, 'EDIT', hash);
    if (replay) {
      if (retryDraft) throw conflict();
      return replay;
    }
    await this.assertCanChange(id, actorId, 'EDIT');
    const draftContext = retryDraft
      ? undefined
      : {
          kind: 'CHECKIN_ACTION' as const,
          targetId: id,
          requestKey: createHash('sha256').update(`CHECKIN_EDIT:${key}`).digest('hex'),
          snapshot: { operation: 'EDIT', key, body },
          noticeKind: 'CONTENT_ACTION_NEEDS_EDIT' as const,
        };
    try {
      if (body.title) await this.safety.assertTextAllowed(actorId, 3, body.title, draftContext);
      if (body.text) await this.safety.assertTextAllowed(actorId, 3, body.text, draftContext);
      if (body.location?.name)
        await this.safety.assertTextAllowed(actorId, 3, body.location.name, draftContext);
      if (body.reason) await this.safety.assertTextAllowed(actorId, 3, body.reason, draftContext);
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
      return await this.db.$transaction(async (tx) => {
        const reference = await tx.checkinSubmission.findUnique({
          where: { id },
          select: { activityId: true },
        });
        if (!reference) throw hidden();
        await tx.$queryRaw`SELECT id FROM activities WHERE id = ${reference.activityId}::uuid FOR UPDATE`;
        const row = await this.locked(tx, id);
        if (!row || row.userId !== actorId) throw hidden();
        const previous = await tx.checkinOperation.findUnique({
          where: { actorId_requestKey: { actorId, requestKey: key } },
        });
        if (previous) {
          if (retryDraft) throw conflict();
          if (
            previous.submissionId !== id ||
            previous.operation !== 'EDIT' ||
            previous.requestHash !== hash
          )
            throw conflict();
          return this.response(id, 'EDIT', previous.versionId);
        }
        if (retryDraft) {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
              AND user_id=${actorId}::uuid AND kind='CHECKIN_ACTION' AND target_id=${id}::uuid
              AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1) throw conflict();
        }
        if (
          row.status !== SubmissionStatus.VALID ||
          Date.now() > row.submittedAt.getTime() + DAY_MS
        )
          throw conflict();
        const current = row.versions[0];
        if (!current || !row.activity.rule) throw conflict();
        const text = body.text === undefined ? current.contentText : body.text?.trim() || null;
        const title = body.title === undefined ? current.title : body.title?.trim();
        if (!title)
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            '请填写打卡标题',
            HttpStatus.BAD_REQUEST,
          );
        if ([...title].length > 40)
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            '标题最多 40 字',
            HttpStatus.BAD_REQUEST,
          );
        const previousIds = current.files.map((item) => item.fileId);
        const fileIds = body.fileIds ?? previousIds;
        if (fileIds.length !== new Set(fileIds).size) throw invalid();
        if (
          text === current.contentText &&
          title === current.title &&
          fileIds.length === previousIds.length &&
          fileIds.every((fileId, index) => fileId === previousIds[index]) &&
          body.location === undefined
        )
          throw conflict();
        const retained = new Set(previousIds);
        const newIds = fileIds.filter((fileId) => !retained.has(fileId));
        if (newIds.length && !body.batchId) throw invalid();
        if (fileIds.length)
          await tx.$queryRaw`SELECT id FROM files WHERE id IN (${Prisma.join(fileIds.map((fileId) => Prisma.sql`${fileId}::uuid`))}) ORDER BY id FOR UPDATE`;
        if (newIds.length)
          await this.files.assertBindable(tx, newIds, row.activityId, actorId, body.batchId!);
        const fileRows = fileIds.length
          ? await tx.file.findMany({
              where: { id: { in: fileIds } },
              select: {
                id: true,
                category: true,
                status: true,
                auditStatus: true,
                audioDurationMs: true,
                sizeBytes: true,
                deletedAt: true,
              },
            })
          : [];
        if (
          fileRows.length !== fileIds.length ||
          fileRows.some(
            (file) =>
              file.auditStatus === 'REJECTED' ||
              (retained.has(file.id) ? file.status !== 'BOUND' : file.status !== 'UPLOADED'),
          )
        )
          throw conflict();
        if (fileRows.some((file) => retained.has(file.id)))
          this.files.assertRetainedMediaSupported(fileRows.filter((file) => retained.has(file.id)));
        const location =
          body.location === undefined
            ? current.location
              ? {
                  latitude: Number(current.location.latitude),
                  longitude: Number(current.location.longitude),
                  name: current.location.name,
                  address: current.location.address,
                  source: current.location.source,
                  accuracyMeters:
                    current.location.accuracyMeters === null
                      ? null
                      : Number(current.location.accuracyMeters),
                  capturedAt: current.location.capturedAt,
                }
              : null
            : body.location === null
              ? null
              : normalizeLocation(body.location);
        assertCheckinContent(
          row.activity.rule.contentRule as unknown as CheckinContentRule,
          text,
          Boolean(location),
          fileRows,
        );
        const version = await tx.checkinSubmissionVersion.create({
          data: {
            submissionId: id,
            versionNo: row.currentVersion + 1,
            contentText: text,
            title,
            bookId: current.bookId,
            bookTitle: current.bookTitle,
            changeType: SubmissionChangeType.EDIT,
            changeReason: body.reason?.trim() || null,
            createdBy: actorId,
          },
        });
        if (fileIds.length)
          await tx.submissionFile.createMany({
            data: fileIds.map((fileId, position) => ({
              submissionVersionId: version.id,
              fileId,
              position,
            })),
          });
        if (newIds.length) {
          const updated = await tx.file.updateMany({
            where: { id: { in: newIds }, status: 'UPLOADED' },
            data: { status: 'BOUND' },
          });
          if (updated.count !== newIds.length) throw conflict();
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
        await tx.checkinSubmission.update({
          where: { id },
          data: { currentVersion: row.currentVersion + 1 },
        });
        await this.audit.write(
          {
            actorId,
            action: 'CHECKIN_EDITED',
            targetType: 'CheckinSubmission',
            targetId: id,
            requestId,
          },
          tx,
        );
        await this.event(tx, id, 'Checkin.VersionCreated', actorId, requestId, {
          versionId: version.id,
          versionNo: row.currentVersion + 1,
        });
        await this.operation(tx, id, actorId, key, hash, 'EDIT', version.id);
        return this.response(id, 'EDIT', version.id);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const previous = await this.replay(actorId, key, id, 'EDIT', hash);
        if (previous) {
          if (retryDraft) throw conflict();
          return previous;
        }
        throw conflict();
      }
      throw error;
    }
  }

  private async syncDaily(
    tx: Prisma.TransactionClient,
    activityId: string,
    userId: string,
    targetDate: Date,
    cap: number | null,
  ) {
    await tx.$executeRaw`INSERT INTO user_activity_daily_stats(activity_id,user_id,stat_date) VALUES (${activityId}::uuid,${userId}::uuid,${targetDate}::date) ON CONFLICT (activity_id,user_id,stat_date) DO NOTHING`;
    const locked = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM user_activity_daily_stats WHERE activity_id=${activityId}::uuid AND user_id=${userId}::uuid AND stat_date=${targetDate}::date FOR UPDATE`;
    const raw = await tx.$queryRaw<
      Array<{ count: bigint; first: Date | null; last: Date | null }>
    >`SELECT COUNT(*) AS count, MIN(submitted_at) AS first, MAX(submitted_at) AS last FROM checkin_submissions WHERE activity_id=${activityId}::uuid AND user_id=${userId}::uuid AND target_date=${targetDate}::date AND status='VALID'::"SubmissionStatus"`;
    const count = Number(raw[0].count);
    if (cap !== null && count >= cap) throw dailyLimit();
    return { id: locked[0].id, count, first: raw[0].first, last: raw[0].last };
  }

  /**
   * Moderator soft-delete used by content-report DELETE_SOFT.
   * Must run inside the caller's transaction; updates daily stats, facts, audit and Outbox.
   */
  async softDeleteForModeration(
    tx: Prisma.TransactionClient,
    id: string,
    actorId: string,
    reason: string | null,
    requestId: string,
  ) {
    const reference = await tx.checkinSubmission.findUnique({
      where: { id },
      select: { activityId: true },
    });
    if (!reference) throw hidden();
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${reference.activityId}::uuid FOR UPDATE`;
    const row = await this.locked(tx, id);
    if (!row) throw hidden();
    if (row.status !== SubmissionStatus.VALID) throw conflict();
    const now = new Date();
    const daily = await this.syncDaily(tx, row.activityId, row.userId, row.targetDate, null);
    await tx.checkinSubmission.update({
      where: { id },
      data: {
        status: SubmissionStatus.DELETED,
        deletedAt: now,
        deletedBy: actorId,
        deleteReason: reason,
      },
    });
    const actual = await tx.$queryRaw<
      Array<{ count: bigint; first: Date | null; last: Date | null }>
    >`SELECT COUNT(*) AS count, MIN(submitted_at) AS first, MAX(submitted_at) AS last FROM checkin_submissions WHERE activity_id=${row.activityId}::uuid AND user_id=${row.userId}::uuid AND target_date=${row.targetDate}::date AND status='VALID'::"SubmissionStatus"`;
    const nextCount = Number(actual[0].count);
    await tx.userActivityDailyStat.update({
      where: { id: daily.id },
      data: {
        validSubmissionCount: nextCount,
        completed: nextCount > 0,
        firstSubmittedAt: actual[0].first,
        lastSubmittedAt: actual[0].last,
      },
    });
    await this.dailyFacts.sync(tx, row.activityId, row.userId, row.targetDate);
    await tx.checkinStatusAudit.create({
      data: {
        submissionId: id,
        fromStatus: SubmissionStatus.VALID,
        toStatus: SubmissionStatus.DELETED,
        actorId,
        reason,
        requestId,
      },
    });
    await this.audit.write(
      {
        actorId,
        action: 'CHECKIN_DELETE',
        targetType: 'CheckinSubmission',
        targetId: id,
        requestId,
        metadata: { source: 'CONTENT_REPORT' },
      },
      tx,
    );
    await this.event(tx, id, 'Checkin.Deleted', actorId, requestId, {
      targetDate: row.targetDate.toISOString().slice(0, 10),
      source: 'CONTENT_REPORT',
    });
  }

  async changeStatus(
    id: string,
    actorId: string,
    key: string,
    operation: 'DELETE' | 'RESTORE' | 'VOID',
    body: CheckinReasonDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!KEY.test(key)) throw invalid();
    const reason = body.reason?.trim() || null;
    if (operation === 'VOID' && !reason) throw invalid();
    const hash = this.fingerprint(id, operation, { reason });
    const replay = await this.replay(actorId, key, id, operation, hash);
    if (replay) {
      if (retryDraft) throw conflict();
      return replay;
    }
    await this.assertCanChange(id, actorId, operation);
    if (reason) {
      try {
        await this.safety.assertTextAllowed(
          actorId,
          3,
          reason,
          retryDraft
            ? undefined
            : {
                kind: 'CHECKIN_ACTION',
                targetId: id,
                requestKey: createHash('sha256')
                  .update(`CHECKIN_ACTION:${operation}:${key}`)
                  .digest('hex'),
                snapshot: { operation, key, reason },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: retryDraft.expiresAt > new Date() ? retryDraft.id : null,
          draftSaved: retryDraft.expiresAt > new Date(),
        });
      }
    }
    try {
      return await withDeadlockRetry(() =>
        this.db.$transaction(async (tx) => {
          const reference = await tx.checkinSubmission.findUnique({
            where: { id },
            select: { activityId: true },
          });
          if (!reference) throw hidden();
          await tx.$queryRaw`SELECT id FROM activities WHERE id = ${reference.activityId}::uuid FOR UPDATE`;
          const row = await this.locked(tx, id);
          if (!row) throw hidden();
          if (operation === 'VOID' ? row.activity.ownerId !== actorId : row.userId !== actorId)
            throw hidden();
          const previous = await tx.checkinOperation.findUnique({
            where: { actorId_requestKey: { actorId, requestKey: key } },
          });
          if (previous) {
            if (retryDraft) throw conflict();
            if (
              previous.submissionId !== id ||
              previous.operation !== operation ||
              previous.requestHash !== hash
            )
              throw conflict();
            return this.response(id, operation, previous.versionId);
          }
        if (retryDraft) {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
              AND user_id=${actorId}::uuid AND kind='CHECKIN_ACTION' AND target_id=${id}::uuid
              AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1) throw conflict();
        }
        const from = row.status;
        const now = new Date();
        if (operation === 'RESTORE') {
          if (
            from !== SubmissionStatus.DELETED ||
            !row.deletedAt ||
            now.getTime() > row.deletedAt.getTime() + 7 * DAY_MS ||
            !row.activity.rule
          )
            throw conflict();
        } else if (from !== SubmissionStatus.VALID) throw conflict();
        const daily = await this.syncDaily(
          tx,
          row.activityId,
          row.userId,
          row.targetDate,
          operation === 'RESTORE' ? row.activity.rule!.dailySubmissionLimit : null,
        );
        const to =
          operation === 'DELETE'
            ? SubmissionStatus.DELETED
            : operation === 'RESTORE'
              ? SubmissionStatus.VALID
              : SubmissionStatus.VOIDED;
        await tx.checkinSubmission.update({
          where: { id },
          data: {
            status: to,
            deletedAt: to === SubmissionStatus.DELETED ? now : null,
            deletedBy: to === SubmissionStatus.DELETED ? actorId : null,
            deleteReason: to === SubmissionStatus.DELETED ? reason : null,
          },
        });
        if (operation === 'RESTORE') {
          const current = row.versions[0];
          if (!current) throw conflict();
          await tx.checkinSubmissionVersion.create({
            data: {
              submissionId: id,
              versionNo: row.currentVersion + 1,
              contentText: current.contentText,
              title: current.title,
              bookId: current.bookId,
              bookTitle: current.bookTitle,
              changeType: SubmissionChangeType.RESTORE,
              changeReason: reason,
              createdBy: actorId,
              files: {
                create: current.files.map((file) => ({
                  fileId: file.fileId,
                  position: file.position,
                })),
              },
              ...(current.location
                ? {
                    location: {
                      create: {
                        latitude: current.location.latitude,
                        longitude: current.location.longitude,
                        name: current.location.name,
                        address: current.location.address,
                        source: current.location.source,
                        accuracyMeters: current.location.accuracyMeters,
                        capturedAt: current.location.capturedAt,
                      },
                    },
                  }
                : {}),
            },
          });
          await tx.checkinSubmission.update({
            where: { id },
            data: { currentVersion: row.currentVersion + 1 },
          });
        }
        const actual = await tx.$queryRaw<
          Array<{ count: bigint; first: Date | null; last: Date | null }>
        >`SELECT COUNT(*) AS count, MIN(submitted_at) AS first, MAX(submitted_at) AS last FROM checkin_submissions WHERE activity_id=${row.activityId}::uuid AND user_id=${row.userId}::uuid AND target_date=${row.targetDate}::date AND status='VALID'::"SubmissionStatus"`;
        const nextCount = Number(actual[0].count);
        await tx.userActivityDailyStat.update({
          where: { id: daily.id },
          data: {
            validSubmissionCount: nextCount,
            completed: nextCount > 0,
            firstSubmittedAt: actual[0].first,
            lastSubmittedAt: actual[0].last,
          },
        });
        await this.dailyFacts.sync(tx, row.activityId, row.userId, row.targetDate);
        await tx.checkinStatusAudit.create({
          data: { submissionId: id, fromStatus: from, toStatus: to, actorId, reason, requestId },
        });
        await this.audit.write(
          {
            actorId,
            action: `CHECKIN_${operation}`,
            targetType: 'CheckinSubmission',
            targetId: id,
            requestId,
          },
          tx,
        );
        await this.event(
          tx,
          id,
          `Checkin.${operation === 'DELETE' ? 'Deleted' : operation === 'RESTORE' ? 'Restored' : 'Voided'}`,
          actorId,
          requestId,
          { targetDate: row.targetDate.toISOString().slice(0, 10) },
        );
        await this.operation(tx, id, actorId, key, hash, operation, null);
        return this.response(id, operation, null);
      }),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (retryDraft) throw conflict();
        const previous = await this.replay(actorId, key, id, operation, hash);
        if (previous) return previous;
        throw conflict();
      }
      throw error;
    }
  }

  private async editDraft(id: string, actorId: string, draftId: string) {
    if (!this.drafts) throw hidden();
    const draft = await this.drafts.detail(actorId, draftId);
    const snapshot = draft.snapshot as { operation?: unknown; key?: unknown; body?: unknown };
    if (
      draft.kind !== 'CHECKIN_ACTION' ||
      draft.targetId !== id ||
      snapshot?.operation !== 'EDIT' ||
      typeof snapshot.key !== 'string' ||
      !KEY.test(snapshot.key) ||
      !snapshot.body ||
      typeof snapshot.body !== 'object' ||
      Array.isArray(snapshot.body)
    )
      throw hidden();
    return { draft, key: snapshot.key };
  }

  async updateEditDraft(id: string, actorId: string, draftId: string, body: EditCheckinDto) {
    const { draft, key } = await this.editDraft(id, actorId, draftId);
    await this.assertCanChange(id, actorId, 'EDIT');
    await this.drafts!.replaceCheckinAction(actorId, draftId, id, draft.updatedAt, {
      operation: 'EDIT',
      key,
      body,
    });
    return { id: draftId };
  }

  async retryEditDraft(id: string, actorId: string, draftId: string, requestId: string) {
    const { draft, key } = await this.editDraft(id, actorId, draftId);
    const values = (draft.snapshot as { body: object }).body;
    const body = plainToInstance(EditCheckinDto, values);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length) throw hidden();
    return this.edit(id, actorId, key, body, requestId, draft);
  }

  async updateStatusDraft(id: string, actorId: string, draftId: string, body: CheckinReasonDto) {
    if (!this.drafts) throw hidden();
    const draft = await this.drafts.detail(actorId, draftId);
    const snapshot = draft.snapshot as { operation?: string; key?: string; reason?: string };
    if (
      draft.kind !== 'CHECKIN_ACTION' ||
      draft.targetId !== id ||
      !['DELETE', 'RESTORE', 'VOID'].includes(snapshot?.operation ?? '') ||
      !KEY.test(snapshot?.key ?? '')
    )
      throw hidden();
    const reason = body.reason?.trim() || null;
    if (snapshot.operation === 'VOID' && !reason) throw invalid();
    await this.assertCanChange(id, actorId, snapshot.operation as Operation);
    await this.drafts.replaceCheckinAction(actorId, draftId, id, draft.updatedAt, {
      operation: snapshot.operation,
      key: snapshot.key,
      reason,
    });
    return { id: draftId };
  }

  async retryStatusDraft(id: string, actorId: string, draftId: string, requestId: string) {
    if (!this.drafts) throw hidden();
    const draft = await this.drafts.detail(actorId, draftId);
    const snapshot = draft.snapshot as { operation?: string; key?: string; reason?: string | null };
    if (
      draft.kind !== 'CHECKIN_ACTION' ||
      draft.targetId !== id ||
      !['DELETE', 'RESTORE', 'VOID'].includes(snapshot?.operation ?? '') ||
      !KEY.test(snapshot?.key ?? '') ||
      (snapshot.reason !== null && typeof snapshot.reason !== 'string')
    )
      throw hidden();
    return this.changeStatus(
      id,
      actorId,
      snapshot.key!,
      snapshot.operation as 'DELETE' | 'RESTORE' | 'VOID',
      { reason: snapshot.reason ?? undefined },
      requestId,
      draft,
    );
  }
}
