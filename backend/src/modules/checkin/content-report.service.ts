import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { CheckinInteractionService } from './checkin-interaction.service';
import { CheckinLifecycleService } from './checkin-lifecycle.service';
import { InboxService } from '../notification/inbox.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import {
  CreateContentReportDto,
  ReportAction,
  ReportDecision,
  ReportReason,
  ReportTarget,
  ReviewContentReportDto,
} from './content-report.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '内容不存在', HttpStatus.NOT_FOUND);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const conflict = () => new AppException(ErrorCode.CONFLICT, '举报状态已变化', HttpStatus.CONFLICT);

@Injectable()
export class ContentReportService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly interactions: CheckinInteractionService,
    private readonly inbox: InboxService,
    private readonly lifecycle: CheckinLifecycleService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async target(tx: Prisma.TransactionClient, type: ReportTarget, id: string) {
    if (type === ReportTarget.CHECKIN_SUBMISSION) {
      const row = await tx.checkinSubmission.findUnique({
        where: { id },
        select: { id: true, userId: true, status: true },
      });
      if (!row || row.status !== 'VALID') throw hidden();
      return { submissionId: id, authorId: row.userId };
    }
    if (type === ReportTarget.CHECKIN_COMMENT) {
      const row = await tx.checkinComment.findUnique({
        where: { id },
        select: { submissionId: true, authorId: true, deletedAt: true },
      });
      if (!row || row.deletedAt) throw hidden();
      return { submissionId: row.submissionId, authorId: row.authorId };
    }
    const row = await tx.checkinReview.findUnique({
      where: { id },
      select: { submissionId: true, authorId: true, deletedAt: true },
    });
    if (!row || row.deletedAt) throw hidden();
    return { submissionId: row.submissionId, authorId: row.authorId };
  }

  private async canReview(tx: Prisma.TransactionClient, submissionId: string, actorId: string) {
    const platform = await tx.platformUserRole.findFirst({
      where: {
        userId: actorId,
        role: { in: ['PLATFORM_MODERATOR', 'PLATFORM_SUPER'] },
      },
      select: { role: true },
    });
    if (platform) return true;
    const row = await tx.checkinSubmission.findUnique({
      where: { id: submissionId },
      include: {
        activity: {
          include: {
            group: { include: { members: { where: { userId: actorId, status: 'ACTIVE' } } } },
          },
        },
      },
    });
    if (!row) throw hidden();
    const activity = row.activity;
    if (activity.group)
      return (
        activity.group.status === 'ACTIVE' &&
        ['OWNER', 'ADMIN'].includes(activity.group.members[0]?.role ?? '')
      );
    return activity.ownerId === actorId;
  }

  async listPlatform(actorId: string, page = 1, pageSize = 20) {
    const allowed = await this.db.platformUserRole.findFirst({
      where: {
        userId: actorId,
        role: { in: ['PLATFORM_MODERATOR', 'PLATFORM_SUPER'] },
      },
    });
    if (!allowed)
      throw new AppException(ErrorCode.FORBIDDEN, '无平台审核权限', HttpStatus.FORBIDDEN);
    const where = {};
    const [total, items] = await this.db.$transaction([
      this.db.contentReport.count({ where }),
      this.db.contentReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  private async assertReportable(
    tx: Prisma.TransactionClient,
    actorId: string,
    body: CreateContentReportDto,
  ) {
    const target = await this.target(tx, body.targetType, body.targetId);
    if (target.authorId === actorId) throw invalid('不能举报自己的内容');
    await this.interactions.detail(target.submissionId, actorId);
    if (
      body.targetType === ReportTarget.CHECKIN_COMMENT ||
      body.targetType === ReportTarget.CHECKIN_REVIEW
    ) {
      const [blocked] = await tx.$queryRaw<Array<{ blocked: boolean }>>`
        SELECT EXISTS(SELECT 1 FROM content_reports WHERE target_type=${body.targetType} AND target_id=${body.targetId}::uuid
          AND status='RESOLVED' AND action IN ('HIDE','DELETE_SOFT')) AS blocked`;
      if (blocked.blocked) throw hidden();
    }
    return target;
  }

  async assertCanReport(actorId: string, body: CreateContentReportDto): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await this.assertReportable(tx, actorId, body);
    });
  }

  async create(
    actorId: string,
    body: CreateContentReportDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    const description = body.description?.trim() || null;
    if (body.reason === ReportReason.OTHER && !description) throw invalid('其他原因须填写说明');
    await this.assertCanReport(actorId, body);
    if (description) {
      try {
        await this.safety.assertTextAllowed(
          actorId,
          3,
          description,
          retryDraft
            ? undefined
            : {
                kind: 'REPORT_ACTION',
                targetId: body.targetId,
                requestKey: createHash('sha256')
                  .update(
                    `REPORT_CREATE:${actorId}:${body.targetType}:${body.targetId}:${requestId}`,
                  )
                  .digest('hex'),
                snapshot: {
                  targetType: body.targetType,
                  targetId: body.targetId,
                  reason: body.reason,
                  description,
                },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    }
    return this.db.$transaction(async (tx) => {
      const target = await this.assertReportable(tx, actorId, body);
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='REPORT_ACTION'
            AND target_id=${body.targetId}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      try {
        const report = await tx.contentReport.create({
          data: {
            submissionId: target.submissionId,
            targetType: body.targetType,
            targetId: body.targetId,
            reporterId: actorId,
            reason: body.reason,
            description,
          },
        });
        await this.audit.write(
          {
            actorId,
            action: 'CONTENT_REPORTED',
            targetType: 'ContentReport',
            targetId: report.id,
            requestId,
            metadata: { targetType: body.targetType, targetId: body.targetId, reason: body.reason },
          },
          tx,
        );
        return report;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw conflict();
        throw error;
      }
    });
  }

  mine(actorId: string) {
    return this.db.contentReport.findMany({
      where: { reporterId: actorId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async list(activityId: string, actorId: string) {
    const activity = await this.db.activity.findUnique({
      where: { id: activityId },
      select: {
        ownerId: true,
        group: {
          select: {
            status: true,
            members: { where: { userId: actorId, status: 'ACTIVE' }, select: { role: true } },
          },
        },
      },
    });
    if (
      !activity ||
      (activity.group
        ? activity.group.status !== 'ACTIVE' ||
          !['OWNER', 'ADMIN'].includes(activity.group.members[0]?.role ?? '')
        : activity.ownerId !== actorId)
    )
      throw hidden();
    return this.db.contentReport.findMany({
      where: { submission: { activityId } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async assertCanReviewReport(id: string, actorId: string, status: ReportDecision) {
    await this.db.$transaction(async (tx) => {
      const report = await tx.contentReport.findUnique({ where: { id } });
      if (!report || !(await this.canReview(tx, report.submissionId, actorId))) throw hidden();
      if (report.status !== 'OPEN' && report.status !== 'IN_REVIEW') throw conflict();
      if (status === ReportDecision.IN_REVIEW && report.status !== 'OPEN') throw conflict();
    });
  }

  async review(
    id: string,
    actorId: string,
    body: ReviewContentReportDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (body.status === ReportDecision.IN_REVIEW && body.action)
      throw invalid('审核中不能执行处理动作');
    if (body.status !== ReportDecision.IN_REVIEW && !body.action)
      throw invalid('完结须指定处理动作');
    if (body.status === ReportDecision.REJECTED && body.action !== ReportAction.NO_ACTION)
      throw invalid('驳回只能不处理');
    await this.assertCanReviewReport(id, actorId, body.status);
    if (body.resolution?.trim())
      try {
        await this.safety.assertTextAllowed(
          actorId,
          3,
          body.resolution.trim(),
          retryDraft
            ? undefined
            : {
                kind: 'REPORT_ACTION',
                targetId: id,
                requestKey: createHash('sha256')
                  .update(`REPORT_REVIEW:${actorId}:${id}:${requestId}`)
                  .digest('hex'),
                snapshot: {
                  operation: 'REVIEW',
                  status: body.status,
                  action: body.action,
                  resolution: body.resolution.trim(),
                },
                noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
              },
        );
      } catch (error) {
        if (!retryDraft || !(error instanceof AppException)) throw error;
        const response = error.getResponse() as { message?: string };
        const available = retryDraft.expiresAt > new Date();
        throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
          draftId: available ? retryDraft.id : null,
          draftSaved: available,
        });
      }
    return this.db.$transaction(async (tx) => {
      const report = await tx.contentReport.findUnique({ where: { id } });
      if (!report || !(await this.canReview(tx, report.submissionId, actorId))) throw hidden();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='REPORT_ACTION'
            AND target_id=${id}::uuid AND updated_at=${retryDraft.updatedAt}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict();
      }
      const changed = await tx.contentReport.updateMany({
        where: {
          id,
          status: {
            in: body.status === ReportDecision.IN_REVIEW ? ['OPEN'] : ['OPEN', 'IN_REVIEW'],
          },
        },
        data: {
          status: body.status,
          action: body.action ?? null,
          reviewerId: actorId,
          resolution: body.resolution?.trim() || null,
          reviewedAt: body.status === ReportDecision.IN_REVIEW ? null : new Date(),
        },
      });
      if (!changed.count) throw conflict();
      if (body.action === ReportAction.DELETE_SOFT) {
        const reason = body.resolution?.trim() || '举报处理';
        if (report.targetType === 'CHECKIN_SUBMISSION') {
          await this.lifecycle.softDeleteForModeration(
            tx,
            report.targetId,
            actorId,
            reason,
            requestId,
          );
        } else if (report.targetType === 'CHECKIN_COMMENT')
          await tx.checkinComment.updateMany({
            where: { id: report.targetId, deletedAt: null },
            data: {
              deletedAt: new Date(),
              deletedBy: actorId,
              deleteReason: reason,
            },
          });
        else if (report.targetType === 'CHECKIN_REVIEW')
          await tx.checkinReview.updateMany({
            where: { id: report.targetId, deletedAt: null },
            data: {
              deletedAt: new Date(),
              deletedBy: actorId,
              deleteReason: reason,
            },
          });
      }
      await this.audit.write(
        {
          actorId,
          action: 'CONTENT_REPORT_REVIEWED',
          targetType: 'ContentReport',
          targetId: id,
          requestId,
          metadata: {
            status: body.status,
            action: body.action ?? '',
            resolution: body.resolution ?? '',
          },
        },
        tx,
      );
      if (body.status !== ReportDecision.IN_REVIEW)
        await this.inbox.event(tx, {
          userId: report.reporterId,
          kind: 'REPORT_RESULT',
          sourceId: id,
          actorId,
        });
      return tx.contentReport.findUniqueOrThrow({ where: { id } });
    });
  }
}
