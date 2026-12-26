import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ActivityMemberStatus,
  ActivityStatus,
  ActivityType,
  GroupMemberStatus,
  GroupStatus,
  Prisma,
  UploadCategory,
  UploadStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import type { CreateUploadSessionDto } from './upload.dto';
import { UploadPolicy } from './upload.policy';
import { skipsWechatMediaReview } from './wechat-media-support.policy';
import { StorageGateway } from './storage.gateway';
import { VideoMetadataProbe } from './video-metadata.probe';
import { AudioMetadataProbe } from './audio-metadata.probe';
import { WechatMediaReviewService } from './wechat-media-review.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import { EnvironmentVariables } from '../../config/environment';
import { effectiveActivity } from '../activity/activity-expiry.policy';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '上传会话不存在', HttpStatus.NOT_FOUND);
const conflict = (message: string) =>
  new AppException(ErrorCode.CONFLICT, message, HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

@Injectable()
export class UploadService {
  private localAcquisitions = 0;

  constructor(
    private readonly db: PrismaService,
    private readonly policy: UploadPolicy,
    private readonly storage: StorageGateway,
    private readonly videoProbe: VideoMetadataProbe,
    private readonly audioProbe: AudioMetadataProbe,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
    private readonly mediaReview: WechatMediaReviewService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private async assertActivity(
    tx: Prisma.TransactionClient,
    activityId: string,
    userId: string,
  ): Promise<void> {
    // Serialize admission with expiry, owner lifecycle writes and dissolution.
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      include: { group: true },
    });
    const member = await tx.activityMember.findUnique({
      where: { activityId_userId: { activityId, userId } },
    });
    const groupMember = activity?.groupId
      ? await tx.groupMember.findUnique({
          where: { groupId_userId: { groupId: activity.groupId, userId } },
        })
      : null;
    if (
      !activity ||
      activity.type !== ActivityType.CHECKIN ||
      (Boolean(activity.groupId) && !activity.planId) ||
      activity.creationKey === 'personal-reading-v1' ||
      effectiveActivity(activity, new Date()).status !== ActivityStatus.PUBLISHED ||
      (activity.groupId
        ? activity.group?.status !== GroupStatus.ACTIVE ||
          groupMember?.status !== GroupMemberStatus.ACTIVE ||
          (!activity.openToMembers && member?.status !== ActivityMemberStatus.ACTIVE)
        : member?.status !== ActivityMemberStatus.ACTIVE)
    )
      throw hidden();
  }

  async assertCanStart(input: CreateUploadSessionDto, userId: string) {
    if (!input.activityId && input.category !== UploadCategory.IMAGE)
      throw invalid('非活动上传仅支持头像或封面图片，书籍上传已关闭');
    const validated = this.policy.validate(input);
    const activityId = input.activityId;
    if (activityId) await this.db.$transaction((tx) => this.assertActivity(tx, activityId, userId));
    return validated;
  }

  async create(
    input: CreateUploadSessionDto,
    userId: string,
    requestKey: string,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestKey)) throw invalid('Idempotency-Key 无效');
    const { extension, mimeType } = await this.assertCanStart(input, userId);
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify([
          input.activityId,
          input.batchId,
          input.category,
          input.originalName,
          mimeType,
          input.sizeBytes,
        ]),
      )
      .digest('hex');
    const existingSession = await this.db.uploadSession.findUnique({
      where: { ownerId_requestKey: { ownerId: userId, requestKey } },
      select: { requestHash: true },
    });
    if (!existingSession) {
      try {
        await this.safety.assertTextAllowed(
          userId,
          3,
          input.originalName,
          retryDraft
            ? undefined
            : {
                kind: 'UPLOAD_INTENT',
                targetId: input.activityId,
                requestKey: createHash('sha256')
                  .update(`UPLOAD_SESSION:${requestKey}`)
                  .digest('hex'),
                snapshot: { ...input, requestKey },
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
    const filenameWechatPassedAt =
      !existingSession && this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live'
        ? new Date()
        : null;
    const session = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}), hashtext(${input.batchId}))::text`;
      if (input.activityId) await this.assertActivity(tx, input.activityId, userId);
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${userId}::uuid AND kind='UPLOAD_INTENT'
            AND target_id IS NOT DISTINCT FROM ${input.activityId ?? null}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1) throw conflict('修改稿版本已变化');
      }
      const existing = await tx.uploadSession.findUnique({
        where: { ownerId_requestKey: { ownerId: userId, requestKey } },
      });
      if (existing) {
        if (existing.requestHash !== requestHash) throw conflict('幂等键已用于其他文件');
        return existing;
      }
      const siblings = await tx.uploadSession.findMany({
        where: {
          ownerId: userId,
          batchId: input.batchId,
          OR: [
            { status: UploadStatus.UPLOADED },
            {
              status: { in: [UploadStatus.PENDING, UploadStatus.CANCELED] },
              expiresAt: { gt: new Date() },
            },
          ],
        },
        select: { category: true, sizeBytes: true, activityId: true },
      });
      if (siblings.some((item) => item.activityId !== (input.activityId ?? null)))
        throw conflict('批次不能跨活动使用');
      const sameCategory = siblings.filter((item) =>
        input.category === UploadCategory.IMAGE
          ? item.category === UploadCategory.IMAGE
          : input.category === UploadCategory.VIDEO
            ? item.category === UploadCategory.VIDEO
            : input.category === UploadCategory.AUDIO
              ? item.category === UploadCategory.AUDIO
              : item.category === UploadCategory.DOCUMENT ||
                item.category === UploadCategory.ARCHIVE,
      ).length;
      if (sameCategory >= this.policy.maxCount(input.category)) throw conflict('附件数量超过限制');
      const total = siblings.reduce((sum, item) => sum + item.sizeBytes, BigInt(input.sizeBytes));
      if (total > BigInt(this.policy.maxTotalBytes())) throw conflict('附件总大小超过限制');
      const id = randomUUID();
      const objectKey = `uploads/${userId}/${input.activityId ?? '00000000-0000-0000-0000-000000000000'}/${id}.${extension}`;
      const created = await tx.uploadSession.create({
        data: {
          id,
          ownerId: userId,
          activityId: input.activityId,
          batchId: input.batchId,
          requestKey,
          requestHash,
          bucket: this.storage.bucket(),
          objectKey,
          originalName: input.originalName,
          filenameWechatPassedAt,
          mimeType,
          sizeBytes: BigInt(input.sizeBytes),
          category: input.category,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'UPLOAD_SESSION_CREATED',
          targetType: 'UploadSession',
          targetId: id,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'UploadSession',
          aggregateId: id,
          eventType: 'Upload.SessionCreated',
          version: 1,
          payload: { ownerId: userId, activityId: input.activityId, sessionId: id },
          requestId,
        },
        tx,
      );
      return created;
    });
    if (session.status !== UploadStatus.PENDING || session.expiresAt <= new Date())
      return this.publicSession(session);
    if (session.expiresAt.getTime() - Date.now() < 30_000) throw conflict('上传会话即将过期');
    const video = session.category === UploadCategory.VIDEO;
    const grant = await this.storage.issue(session.objectKey, session.id, session.expiresAt, video);
    return {
      ...this.publicSession(session),
      grant: video
        ? {
            ...grant,
            multipart: true,
            partSizeBytes: 5 * 1024 * 1024,
            partCount: Math.ceil(Number(session.sizeBytes) / (5 * 1024 * 1024)),
          }
        : grant,
    };
  }

  private async withFileId(session: {
    id: string;
    status: UploadStatus;
    objectKey: string;
    expiresAt: Date;
  }) {
    if (session.status !== UploadStatus.UPLOADED) return this.publicSession(session);
    const file = await this.db.file.findUnique({
      where: { uploadSessionId: session.id },
      select: { id: true },
    });
    return { ...this.publicSession(session), fileId: file?.id };
  }

  async complete(id: string, userId: string, requestId: string) {
    const session = await this.db.uploadSession.findUnique({ where: { id } });
    if (!session || session.ownerId !== userId) throw hidden();
    if (session.status === UploadStatus.UPLOADED) {
      const result = await this.withFileId(session);
      if ('fileId' in result && result.fileId) await this.mediaReview.submit(result.fileId);
      return result;
    }
    if (session.status !== UploadStatus.PENDING) throw conflict('上传会话状态不可完成');
    if (session.expiresAt <= new Date()) throw conflict('上传会话已过期');
    if (
      this.storage.isLocal() &&
      (await this.db.uploadStreamLease.count({
        where: { sessionId: id, status: 'ACTIVE', expiresAt: { gt: new Date() } },
      }))
    )
      throw conflict('文件仍在上传中');
    const source = await this.storage.head(session.objectKey);
    if (
      !source ||
      source.sizeBytes !== Number(session.sizeBytes) ||
      this.policy.normalizeMime(source.mimeType) !== session.mimeType
    )
      throw conflict('存储对象 MIME 或大小与会话不符');
    const object = await this.storage.seal(session.objectKey, source);
    try {
      if (!object) throw conflict('存储对象不存在');
      if (
        object.sizeBytes !== Number(session.sizeBytes) ||
        this.policy.normalizeMime(object.mimeType) !== session.mimeType
      )
        throw conflict('存储对象 MIME 或大小与会话不符');
      const extension = object.objectKey.split('.').pop() ?? '';
      if (
        !this.policy.verifySignature(
          extension,
          await this.storage.prefix(object.objectKey, object.etag),
        )
      )
        throw conflict('存储对象内容与文件类型不符');
      const videoDurationMs =
        session.category === UploadCategory.VIDEO
          ? (await this.videoProbe.probe(object.objectKey, Number(session.sizeBytes))).durationMs
          : null;
      if (videoDurationMs !== null && videoDurationMs > this.policy.maxVideoDurationMs())
        throw conflict('视频时长超过限制');
      const audioDurationMs =
        session.category === UploadCategory.AUDIO
          ? (
              await this.audioProbe.probe(
                object.objectKey,
                Number(session.sizeBytes),
                session.originalName,
              )
            ).durationMs
          : null;
      if (audioDurationMs !== null && audioDurationMs > this.policy.maxAudioDurationMs())
        throw conflict('音频时长超过限制');
      const result = await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM upload_sessions WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.uploadSession.findUniqueOrThrow({ where: { id } });
        if (current.status === UploadStatus.UPLOADED) {
          const existing = await tx.file.findUnique({
            where: { uploadSessionId: id },
            select: { id: true },
          });
          return { ...this.publicSession(current), fileId: existing?.id };
        }
        if (current.status !== UploadStatus.PENDING || current.expiresAt <= new Date())
          throw conflict('上传会话状态不可完成');
        if (
          this.storage.isLocal() &&
          (await tx.uploadStreamLease.count({
            where: { sessionId: id, status: 'ACTIVE', expiresAt: { gt: new Date() } },
          }))
        )
          throw conflict('文件仍在上传中');
        if (!current.activityId && current.category !== UploadCategory.IMAGE)
          throw invalid('书籍上传已关闭');
        if (current.activityId) await this.assertActivity(tx, current.activityId, userId);
        const updated = await tx.uploadSession.update({
          where: { id },
          data: {
            status: UploadStatus.UPLOADED,
            objectKey: object.objectKey,
            etag: object.etag,
            uploadedAt: new Date(),
          },
        });
        const auditStatus = skipsWechatMediaReview(current.category) ? 'PASSED' : 'PENDING';
        const fileId = randomUUID();
        await tx.$executeRaw`
        INSERT INTO files (id, upload_session_id, owner_id, activity_id, bucket, object_key,
          original_name, filename_wechat_passed_at, mime_type, size_bytes, etag, category, audit_status, uploaded_at, updated_at, video_duration_ms, audio_duration_ms)
        VALUES (${fileId}::uuid, ${id}::uuid, ${current.ownerId}::uuid,
          ${current.activityId}::uuid, ${current.bucket}, ${object.objectKey},
          ${current.originalName}, ${current.filenameWechatPassedAt}, ${current.mimeType}, ${current.sizeBytes},
          ${object.etag ?? null}, ${current.category}::"UploadCategory", ${auditStatus}::"FileAuditStatus",
          ${updated.uploadedAt}, CURRENT_TIMESTAMP, ${videoDurationMs}, ${audioDurationMs})
        ON CONFLICT (upload_session_id) DO NOTHING
      `;
        const bound = await tx.file.findUnique({
          where: { uploadSessionId: id },
          select: { id: true },
        });
        const resolvedFileId = bound?.id ?? fileId;
        await this.audit.write(
          {
            actorId: userId,
            action: 'UPLOAD_SESSION_COMPLETED',
            targetType: 'UploadSession',
            targetId: id,
            requestId,
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'UploadSession',
            aggregateId: id,
            eventType: 'Upload.SessionCompleted',
            version: 1,
            payload: { ownerId: userId, activityId: current.activityId, sessionId: id },
            requestId,
          },
          tx,
        );
        if (current.category === UploadCategory.VIDEO) {
          const job = await tx.videoProcessingJob.findUnique({ where: { fileId: resolvedFileId } });
          if (!job) await tx.videoProcessingJob.create({ data: { fileId: resolvedFileId } });
          await this.outbox.enqueue(
            {
              aggregateType: 'File',
              aggregateId: resolvedFileId,
              eventType: 'Video.Uploaded',
              version: 1,
              payload: {
                fileId: resolvedFileId,
                activityId: current.activityId,
                ownerId: userId,
                durationMs: videoDurationMs,
              },
              requestId,
            },
            tx,
          );
        }
        return { ...this.publicSession(updated), fileId: resolvedFileId };
      });
      if (result.fileId) await this.mediaReview.submit(result.fileId);
      return result;
    } finally {
      // Delete only after a successful DB lookup proves this candidate has no committed reference.
      // If DB state cannot be established, retain it for reconciliation instead of risking live data.
      const referenced = await this.db.file
        .findUnique({ where: { objectKey: object.objectKey }, select: { id: true } })
        .catch(() => undefined);
      if (referenced === null) await this.storage.delete(object.objectKey).catch(() => undefined);
    }
  }

  async cancel(id: string, userId: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM upload_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const session = await tx.uploadSession.findUnique({ where: { id } });
      if (!session || session.ownerId !== userId) throw hidden();
      if (session.status === UploadStatus.CANCELED) return this.publicSession(session);
      if (session.status !== UploadStatus.PENDING && session.status !== UploadStatus.UPLOADED)
        throw conflict('上传会话状态不可取消');
      if (
        this.storage.isLocal() &&
        (await tx.uploadStreamLease.count({
          where: { sessionId: id, status: 'ACTIVE', expiresAt: { gt: new Date() } },
        }))
      )
        throw conflict('文件仍在上传中');
      const updated = await tx.uploadSession.update({
        where: { id },
        data: { status: UploadStatus.CANCELED, canceledAt: new Date() },
      });
      if (session.status === UploadStatus.UPLOADED)
        await tx.$executeRaw`
          UPDATE files SET status = 'BLOCKED'::"FileStatus", updated_at = CURRENT_TIMESTAMP
          WHERE upload_session_id = ${id}::uuid AND status = 'UPLOADED'::"FileStatus"
        `;
      await this.audit.write(
        {
          actorId: userId,
          action: 'UPLOAD_SESSION_CANCELED',
          targetType: 'UploadSession',
          targetId: id,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'UploadSession',
          aggregateId: id,
          eventType: 'Upload.SessionCanceled',
          version: 1,
          payload: { ownerId: userId, activityId: session.activityId, sessionId: id },
          requestId,
        },
        tx,
      );
      return this.publicSession(updated);
    });
  }

  async receiveLocal(
    id: string,
    userId: string,
    mimeType: string,
    source: Readable,
    partNumber?: number,
  ): Promise<void> {
    const acquire = () =>
      this.db.$transaction(async (tx) => {
        // One short capacity gate makes the global and per-user counts atomic across API instances.
        const [gate] = await tx.$queryRaw<Array<{ ok: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtext('upload-capacity'), 0) AS ok`;
        if (!gate?.ok) return null;
        const now = new Date();
        await tx.uploadStreamLease.updateMany({
          where: { status: 'ACTIVE', expiresAt: { lte: now } },
          data: { status: 'EXPIRED' },
        });
        await tx.$queryRaw`SELECT id FROM upload_sessions WHERE id=${id}::uuid FOR UPDATE`;
        const session = await tx.uploadSession.findUnique({ where: { id } });
        if (
          !session ||
          session.ownerId !== userId ||
          session.status !== UploadStatus.PENDING ||
          session.expiresAt <= now
        )
          throw hidden();
        if (await tx.uploadStreamLease.count({ where: { sessionId: id, status: 'ACTIVE' } }))
          throw conflict('该文件正在上传');
        if (
          (await tx.uploadStreamLease.count({ where: { ownerId: userId, status: 'ACTIVE' } })) >= 2
        )
          throw new AppException(ErrorCode.RATE_LIMITED, '同时上传数量超过限制', 429);
        if ((await tx.uploadStreamLease.count({ where: { status: 'ACTIVE' } })) >= 8)
          throw new AppException(ErrorCode.RATE_LIMITED, '上传服务繁忙', 429);
        let expected = Number(session.sizeBytes);
        if (partNumber === undefined) {
          if (
            session.category === UploadCategory.VIDEO ||
            this.policy.normalizeMime(mimeType) !== session.mimeType
          )
            throw invalid('上传类型不符');
        } else {
          if (session.category !== UploadCategory.VIDEO) throw hidden();
          const count = Math.ceil(expected / (5 * 1024 * 1024));
          if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count)
            throw invalid('分片序号无效');
          expected =
            partNumber < count ? 5 * 1024 * 1024 : expected - (count - 1) * 5 * 1024 * 1024;
        }
        const leaseId = randomUUID();
        const tempObjectKey = session.objectKey.replace(
          /\/[0-9a-f-]{36}(\.[a-z0-9]+)$/,
          `/${leaseId}$1`,
        );
        if (tempObjectKey === session.objectKey) throw conflict('上传对象路径无效');
        const expiresAt = new Date(Math.min(session.expiresAt.getTime(), now.getTime() + 55_000));
        await tx.uploadStreamLease.create({
          data: {
            id: leaseId,
            sessionId: id,
            ownerId: userId,
            tempObjectKey,
            status: 'ACTIVE',
            expiresAt,
          },
        });
        return {
          leaseId,
          tempObjectKey,
          objectKey: session.objectKey,
          expected,
          mimeType: session.mimeType,
        };
      });
    // Bound contenders before entering Prisma's pool. A busy capacity gate is
    // retried outside any transaction so free slots can fill without holding connections.
    if (this.localAcquisitions >= 12)
      throw new AppException(ErrorCode.RATE_LIMITED, '上传服务繁忙', 429);
    this.localAcquisitions++;
    let lease: Awaited<ReturnType<typeof acquire>> = null;
    try {
      for (let attempt = 0; attempt < 12; attempt++) {
        lease = await acquire();
        if (lease) break;
        await new Promise((resolve) => setTimeout(resolve, 10 + attempt * 5));
      }
    } finally {
      this.localAcquisitions--;
    }
    if (!lease) throw new AppException(ErrorCode.RATE_LIMITED, '上传服务繁忙', 429);
    try {
      await this.storage.putLocalStream(
        lease.tempObjectKey,
        source,
        lease.expected,
        lease.mimeType,
        partNumber,
      );
      if (partNumber === undefined) {
        const object = await this.storage.head(lease.tempObjectKey);
        if (!object || object.sizeBytes !== lease.expected || object.mimeType !== lease.mimeType)
          throw conflict('上传对象与会话不符');
      }
      await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM upload_sessions WHERE id=${id}::uuid FOR UPDATE`;
        const [session, current] = await Promise.all([
          tx.uploadSession.findUnique({ where: { id } }),
          tx.uploadStreamLease.findUnique({ where: { id: lease.leaseId } }),
        ]);
        if (
          !session ||
          session.ownerId !== userId ||
          session.status !== UploadStatus.PENDING ||
          session.expiresAt <= new Date()
        )
          throw hidden();
        if (!current || current.status !== 'ACTIVE' || current.expiresAt <= new Date())
          throw conflict('上传租约已过期，请重试');
        if (session.objectKey !== lease.objectKey || Number(session.sizeBytes) < lease.expected)
          throw conflict('上传会话已变化');
        await this.storage.promoteLocalStream(lease.tempObjectKey, lease.objectKey, partNumber);
        await tx.uploadStreamLease.update({
          where: { id: lease.leaseId },
          data: { status: 'RELEASED' },
        });
      });
    } finally {
      await this.db.uploadStreamLease
        .updateMany({
          where: { id: lease.leaseId, status: 'ACTIVE' },
          data: { status: 'RELEASED' },
        })
        .catch(() => undefined);
      await this.storage.delete(lease.tempObjectKey).catch(() => undefined);
    }
  }

  async localUpload(id: string, userId: string, mimeType: string, bytes: Buffer): Promise<void> {
    const session = await this.db.uploadSession.findUnique({ where: { id } });
    if (
      !session ||
      session.ownerId !== userId ||
      session.category === UploadCategory.VIDEO ||
      session.status !== UploadStatus.PENDING ||
      session.expiresAt <= new Date()
    )
      throw hidden();
    if (
      this.policy.normalizeMime(mimeType) !== session.mimeType ||
      bytes.length !== Number(session.sizeBytes)
    )
      throw invalid('本地上传 MIME 或大小不符');
    await this.storage.putLocal(session.objectKey, {
      sizeBytes: bytes.length,
      mimeType: session.mimeType,
      bytes,
    });
  }

  async localVideoPart(
    id: string,
    userId: string,
    partNumber: number,
    bytes: Buffer,
  ): Promise<void> {
    const session = await this.db.uploadSession.findUnique({ where: { id } });
    if (
      !session ||
      session.ownerId !== userId ||
      session.category !== UploadCategory.VIDEO ||
      session.status !== UploadStatus.PENDING ||
      session.expiresAt <= new Date()
    )
      throw hidden();
    const count = Math.ceil(Number(session.sizeBytes) / (5 * 1024 * 1024));
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count)
      throw invalid('分片序号无效');
    const expected =
      partNumber < count
        ? 5 * 1024 * 1024
        : Number(session.sizeBytes) - (count - 1) * 5 * 1024 * 1024;
    if (bytes.length !== expected) throw invalid('分片大小无效');
    await this.storage.putLocalPart(session.objectKey, partNumber, bytes);
  }

  async assembleLocalVideo(id: string, userId: string): Promise<void> {
    const session = await this.db.uploadSession.findUnique({ where: { id } });
    if (
      !session ||
      session.ownerId !== userId ||
      session.category !== UploadCategory.VIDEO ||
      session.status !== UploadStatus.PENDING ||
      session.expiresAt <= new Date()
    )
      throw hidden();
    if (
      await this.db.uploadStreamLease.count({
        where: { sessionId: id, status: 'ACTIVE', expiresAt: { gt: new Date() } },
      })
    )
      throw conflict('分片仍在上传中');
    await this.storage.assembleLocalParts(
      session.objectKey,
      Number(session.sizeBytes),
      session.mimeType,
    );
  }

  private publicSession(session: {
    id: string;
    status: UploadStatus;
    objectKey: string;
    expiresAt: Date;
  }) {
    return {
      id: session.id,
      status: session.status,
      objectKey: session.objectKey,
      expiresAt: session.expiresAt,
    };
  }
}
