import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { FileAuditStatus } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PlatformRoleService } from '../platform/platform-role.service';
import { MODERATION_ROLES } from '../platform/platform-role.constants';
import { StorageGateway } from './storage.gateway';
import { displayFilename } from './filename-display.policy';

const hidden = () => new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', 404);

@Injectable()
export class FileReviewService {
  constructor(
    private readonly db: PrismaService,
    private readonly roles: PlatformRoleService,
    private readonly storage: StorageGateway,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  async pending(actorId: string, page: number, pageSize: number) {
    await this.roles.requireAny(actorId, MODERATION_ROLES);
    const where = {
      auditStatus: FileAuditStatus.PENDING,
      deletedAt: null,
      status: { in: ['UPLOADED', 'BOUND'] as ('UPLOADED' | 'BOUND')[] },
    };
    const [total, items] = await this.db.$transaction([
      this.db.file.count({ where }),
      this.db.file.findMany({
        where,
        orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          ownerId: true,
          category: true,
          originalName: true,
          filenameWechatPassedAt: true,
          mimeType: true,
          sizeBytes: true,
          uploadedAt: true,
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: items.map((f) => ({
        id: f.id,
        ownerId: f.ownerId,
        category: f.category,
        originalName: displayFilename(
          f,
          actorId,
          this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
        ),
        mimeType: f.mimeType,
        sizeBytes: Number(f.sizeBytes),
        uploadedAt: f.uploadedAt,
      })),
    };
  }

  async access(actorId: string, id: string, requestId: string) {
    await this.roles.requireAny(actorId, MODERATION_ROLES);
    const file = await this.db.file.findUnique({ where: { id } });
    if (!file || file.deletedAt || !['UPLOADED', 'BOUND'].includes(file.status)) throw hidden();
    const object = await this.storage.head(file.objectKey);
    if (
      !object ||
      object.sizeBytes !== Number(file.sizeBytes) ||
      object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
      object.etag !== file.etag
    )
      throw hidden();
    // The only non-owner exception for PENDING content: explicit moderator access, audited.
    await this.audit.write({
      actorId,
      action: 'FILE_REVIEW_ACCESS',
      targetType: 'File',
      targetId: id,
      requestId,
    });
    const mode =
      ['IMAGE', 'AUDIO', 'VIDEO'].includes(file.category) || file.mimeType === 'application/pdf'
        ? 'PREVIEW'
        : 'DOWNLOAD';
    return { ...this.storage.accessUrl(file.objectKey, id, mode, file.mimeType), mode };
  }

  async review(
    actorId: string,
    id: string,
    decision: 'PASSED' | 'REJECTED',
    reason: string,
    requestId: string,
  ) {
    if (this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live')
      throw new AppException(ErrorCode.FORBIDDEN, '当前仅支持微信自动审核', HttpStatus.FORBIDDEN);
    await this.roles.requireAny(actorId, MODERATION_ROLES);
    if (reason.trim().length < 5)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '请填写至少五个字的审核理由', 400);
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM files WHERE id=${id}::uuid FOR UPDATE`;
        const file = await tx.file.findUnique({ where: { id } });
        if (!file || file.deletedAt || !['UPLOADED', 'BOUND'].includes(file.status)) throw hidden();
        if (file.ownerId === actorId)
          throw new AppException(ErrorCode.FORBIDDEN, '不能审核本人上传的文件', 403);
        if (file.auditStatus === decision) return { id, auditStatus: decision };
        if (file.auditStatus !== 'PENDING' && decision === 'PASSED') {
          throw new AppException(
            ErrorCode.CONFLICT,
            '拒绝的文件须重新上传审核',
            HttpStatus.CONFLICT,
          );
        }
        // Freeze legacy uploads too, so an old outstanding upload grant cannot change approved bytes.
        let objectKey = file.objectKey;
        let etag = file.etag;
        if (decision === 'PASSED') {
          const object = await this.storage.head(objectKey);
          if (
            !object ||
            object.etag !== etag ||
            object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
            object.sizeBytes !== Number(file.sizeBytes)
          )
            throw hidden();
          if (!objectKey.startsWith('sealed/')) {
            const sealed = await this.storage.seal(objectKey, object);
            objectKey = sealed.objectKey;
            etag = sealed.etag ?? null;
            await tx.uploadSession.update({
              where: { id: file.uploadSessionId },
              data: { objectKey, etag },
            });
          }
        }
        await tx.file.update({ where: { id }, data: { auditStatus: decision, objectKey, etag } });
        await this.audit.write(
          {
            actorId,
            action: 'FILE_REVIEWED',
            targetType: 'File',
            targetId: id,
            requestId,
            metadata: { decision, reason: reason.trim() },
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'File',
            aggregateId: id,
            eventType: 'File.Reviewed',
            version: 1,
            payload: { fileId: id, decision },
            requestId,
          },
          tx,
        );
        return { id, auditStatus: decision };
      },
      { timeout: 30_000 },
    );
  }
}
