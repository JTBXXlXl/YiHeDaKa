import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GroupManagementAction,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  SubmissionStatus,
  UploadCategory,
  FileStatus,
  FileAuditStatus,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { StorageGateway } from '../file/storage.gateway';
import type { GroupMemberAudioAccessDto } from './group-member-audio-access.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '录音不存在', HttpStatus.NOT_FOUND);
const forbidden = () =>
  new AppException(ErrorCode.FORBIDDEN, '仅圈主或管理员可播放成员录音', HttpStatus.FORBIDDEN);
const conflict = () => new AppException(ErrorCode.CONFLICT, '录音暂不可播放', HttpStatus.CONFLICT);

@Injectable()
export class GroupMemberAudioAccessService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  async grant(
    actorId: string,
    groupId: string,
    submissionId: string,
    fileId: string,
    requestId: string,
  ): Promise<GroupMemberAudioAccessDto> {
    return this.db.$transaction(
      async (tx) => {
        // Group mutations lock this row, and submission lifecycle mutations lock
        // the submission row. Keep permission, file state and audit in one boundary.
        await tx.$queryRaw`SELECT id FROM groups WHERE id=${groupId}::uuid FOR SHARE`;
        const group = await tx.group.findUnique({ where: { id: groupId } });
        if (!group) throw hidden();
        if (group.status !== GroupStatus.ACTIVE) throw forbidden();
        const actor = await tx.groupMember.findUnique({
          where: { groupId_userId: { groupId, userId: actorId } },
        });
        if (
          !actor ||
          actor.status !== GroupMemberStatus.ACTIVE ||
          (actor.role !== GroupRole.OWNER && actor.role !== GroupRole.ADMIN)
        )
          throw forbidden();

        await tx.$queryRaw`SELECT id FROM checkin_submissions WHERE id=${submissionId}::uuid FOR SHARE`;
        const submission = await tx.checkinSubmission.findUnique({
          where: { id: submissionId },
          include: { activity: { select: { id: true, groupId: true, type: true } } },
        });
        if (
          !submission ||
          submission.activity.groupId !== groupId ||
          submission.activity.type !== 'CHECKIN'
        )
          throw hidden();
        const target = await tx.groupMember.findUnique({
          where: { groupId_userId: { groupId, userId: submission.userId } },
        });
        if (
          !target ||
          submission.submittedAt < target.joinedAt ||
          (target.leftAt && submission.submittedAt > target.leftAt)
        )
          throw hidden();
        if (submission.status !== SubmissionStatus.VALID) throw conflict();

        const version = await tx.checkinSubmissionVersion.findUnique({
          where: { submissionId_versionNo: { submissionId, versionNo: submission.currentVersion } },
        });
        if (!version) throw hidden();
        const binding = await tx.submissionFile.findUnique({
          where: { submissionVersionId_fileId: { submissionVersionId: version.id, fileId } },
          include: { file: { include: { uploadSession: true, wechatReview: true } } },
        });
        if (!binding) throw hidden();
        const file = binding.file;
        if (
          file.category !== UploadCategory.AUDIO ||
          file.ownerId !== submission.userId ||
          file.activityId !== submission.activityId
        )
          throw hidden();
        if (file.deletedAt || file.status !== FileStatus.BOUND || file.auditStatus !== FileAuditStatus.PASSED)
          throw conflict();
        if (
          this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live' &&
          (file.wechatReview?.state !== 'PASSED' ||
            file.wechatReview.objectKey !== file.objectKey ||
            file.wechatReview.etag !== file.etag)
        )
          throw conflict();
        if (
          !Number.isSafeInteger(file.audioDurationMs) ||
          !file.audioDurationMs ||
          file.audioDurationMs > 600000
        )
          throw conflict();
        const session = file.uploadSession;
        if (
          session.ownerId !== submission.userId ||
          session.activityId !== submission.activityId ||
          session.category !== UploadCategory.AUDIO ||
          session.objectKey !== file.objectKey ||
          session.status !== 'UPLOADED'
        )
          throw hidden();
        const expectedPrefix = `uploads/${submission.userId}/${submission.activityId}/${session.id}.`;
        if (
          !file.objectKey.replace(/^sealed\/[0-9a-f-]{36}\//, '').startsWith(expectedPrefix) ||
          !/\.(m4a|mp3|aac)$/.test(file.objectKey)
        )
          throw hidden();

        const object = await this.storage.head(file.objectKey);
        if (
          !object ||
          object.sizeBytes !== Number(file.sizeBytes) ||
          object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
          (file.etag && object.etag && file.etag !== object.etag)
        )
          throw conflict();
        const grant = this.storage.accessUrl(file.objectKey, file.id, 'PREVIEW', file.mimeType);
        await tx.groupManagementLog.create({
          data: {
            groupId,
            actorId,
            targetUserId: submission.userId,
            action: GroupManagementAction.AUDIO_PREVIEW_GRANTED,
            requestId,
            afterState: { submissionId, fileId, expiresAt: grant.expiresAt.toISOString() },
          },
        });
        return { fileId, durationMs: file.audioDurationMs, ...grant, mode: 'PREVIEW' };
      },
      { timeout: 12_000, maxWait: 5_000 },
    );
  }
}
