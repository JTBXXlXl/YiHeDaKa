import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../config/environment';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { Prisma, UploadCategory } from '@prisma/client';
import { FileAccessMode } from './file.dto';
import { StorageGateway } from './storage.gateway';
import { UploadPolicy } from './upload.policy';
import { displayFilename } from './filename-display.policy';

interface FileRow {
  id: string;
  activityId: string | null;
  ownerId: string;
  originalName: string;
  filenameWechatPassedAt: Date | null;
  mimeType: string;
  sizeBytes: bigint;
  category: string;
  status: string;
  deletedAt: Date | null;
  auditStatus: string;
  uploadedAt: Date;
  objectKey: string;
  etag: string | null;
  videoDurationMs: number | null;
  audioDurationMs: number | null;
  coverStatus: string | null;
}

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '文件不存在', HttpStatus.NOT_FOUND);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '文件状态不可访问', HttpStatus.CONFLICT);
const audioInvalid = () =>
  new AppException(
    ErrorCode.AUDIO_FILE_INVALID,
    '录音无效或未上传完成，请重录后再试',
    HttpStatus.CONFLICT,
  );

@Injectable()
export class FileService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageGateway,
    private readonly policy: UploadPolicy,
    private readonly audit: AuditService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** Existing attachment references must obey the same live-mode media limit as new uploads. */
  assertRetainedMediaSupported(
    files: Array<{ category: string; sizeBytes: bigint; deletedAt: Date | null }>,
  ) {
    if (files.some((file) => file.deletedAt)) throw conflict();
    if (
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live' &&
      files.some(
        (file) =>
          !['IMAGE', 'AUDIO'].includes(file.category) || file.sizeBytes > 10n * 1024n * 1024n,
      )
    )
      throw conflict();
  }

  /** M4-BE-01 invokes this inside its submission transaction before linking version rows. */
  async assertBindable(
    tx: Prisma.TransactionClient,
    fileIds: string[],
    activityId: string,
    ownerId: string,
    batchId: string,
  ): Promise<void> {
    if (fileIds.length === 0) return;
    if (
      fileIds.length !== new Set(fileIds).size ||
      fileIds.some((id) => !/^[0-9a-f-]{36}$/.test(id))
    )
      throw conflict();
    const rows = await tx.$queryRaw<Array<FileRow & { batchId: string; sessionStatus: string }>>`
      SELECT f.id, f.activity_id AS "activityId", f.owner_id AS "ownerId",
        f.original_name AS "originalName", f.filename_wechat_passed_at AS "filenameWechatPassedAt", f.mime_type AS "mimeType",
        f.size_bytes AS "sizeBytes", f.category::text, f.status::text, f.deleted_at AS "deletedAt",
        f.audit_status::text AS "auditStatus", f.uploaded_at AS "uploadedAt",
        f.object_key AS "objectKey", f.etag, s.batch_id AS "batchId",
        s.status::text AS "sessionStatus", f.audio_duration_ms AS "audioDurationMs"
      FROM files f JOIN upload_sessions s ON s.id = f.upload_session_id
      WHERE f.id IN (${Prisma.join(fileIds.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY f.id FOR UPDATE OF f
    `;
    if (
      rows.length !== fileIds.length ||
      rows.some(
        (f) => f.ownerId !== ownerId || f.activityId !== activityId || f.batchId !== batchId,
      )
    )
      throw hidden();
    if (
      rows.some(
        (f) =>
          f.deletedAt ||
          f.status !== 'UPLOADED' ||
          f.sessionStatus !== 'UPLOADED' ||
          f.auditStatus === 'REJECTED',
      )
    )
      throw rows.some((f) => f.category === 'AUDIO') ? audioInvalid() : hidden();
    if (
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live' &&
      rows.some(
        (f) => !['IMAGE', 'AUDIO'].includes(f.category) || f.sizeBytes > 10n * 1024n * 1024n,
      )
    )
      throw conflict();
    const imageCount = rows.filter((f) => f.category === 'IMAGE').length;
    const videoCount = rows.filter((f) => f.category === 'VIDEO').length;
    const audioCount = rows.filter((f) => f.category === 'AUDIO').length;
    const otherCount = rows.length - imageCount - videoCount - audioCount;
    if (audioCount > this.policy.maxCount(UploadCategory.AUDIO)) throw audioInvalid();
    if (
      imageCount > this.policy.maxCount(UploadCategory.IMAGE) ||
      videoCount > this.policy.maxCount(UploadCategory.VIDEO) ||
      otherCount > this.policy.maxCount(UploadCategory.DOCUMENT) ||
      rows.reduce((sum, f) => sum + f.sizeBytes, 0n) > BigInt(this.policy.maxTotalBytes())
    )
      throw conflict();
    for (const file of rows) {
      if (
        file.category === 'AUDIO' &&
        (!file.audioDurationMs || file.audioDurationMs > this.policy.maxAudioDurationMs())
      )
        throw audioInvalid();
      const object = await this.storage.head(file.objectKey);
      if (
        !object ||
        object.sizeBytes !== Number(file.sizeBytes) ||
        object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
        (file.etag && object.etag !== file.etag)
      )
        throw file.category === 'AUDIO' ? audioInvalid() : conflict();
      const extension = file.objectKey.split('.').pop() ?? '';
      if (
        !this.policy.verifySignature(
          extension,
          await this.storage.prefix(file.objectKey, object.etag),
        )
      )
        throw file.category === 'AUDIO' ? audioInvalid() : conflict();
    }
  }

  private async ownedUploaded(id: string, userId: string): Promise<FileRow> {
    const rows = await this.db.$queryRaw<FileRow[]>`
      SELECT f.id, f.activity_id AS "activityId", f.owner_id AS "ownerId",
        f.original_name AS "originalName", f.filename_wechat_passed_at AS "filenameWechatPassedAt", f.mime_type AS "mimeType",
        f.size_bytes AS "sizeBytes", f.category::text, f.status::text, f.deleted_at AS "deletedAt",
        f.audit_status::text AS "auditStatus", f.uploaded_at AS "uploadedAt",
        f.object_key AS "objectKey", f.etag,
        f.video_duration_ms AS "videoDurationMs", f.audio_duration_ms AS "audioDurationMs", v.cover_status::text AS "coverStatus"
      FROM files f
      LEFT JOIN video_processing_jobs v ON v.file_id = f.id
      JOIN upload_sessions s ON s.id = f.upload_session_id
      LEFT JOIN activities a ON a.id = f.activity_id
      LEFT JOIN activity_members m ON m.activity_id = f.activity_id AND m.user_id = ${userId}::uuid
      LEFT JOIN groups g ON g.id = a.group_id
      LEFT JOIN group_members gm ON gm.group_id = a.group_id AND gm.user_id = ${userId}::uuid
      LEFT JOIN submission_files sf ON sf.file_id = f.id
      LEFT JOIN checkin_submission_versions sv ON sv.id = sf.submission_version_id
      LEFT JOIN checkin_submissions cs ON cs.id = sv.submission_id
      LEFT JOIN activity_rules ar ON ar.activity_id = a.id
      WHERE f.id = ${id}::uuid
        AND f.deleted_at IS NULL
        AND s.status = 'UPLOADED'::"UploadStatus"
        AND (
          (f.activity_id IS NULL AND f.owner_id = ${userId}::uuid
            AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus"))
          OR
          (f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM feedback_attachments fa
            JOIN feedback_tickets ft ON ft.id = fa.ticket_id
            WHERE fa.file_id = f.id
              AND fa.purpose = 'FEEDBACK_ATTACHMENT'
              AND (
                ft.user_id = ${userId}::uuid
                OR EXISTS (
                  SELECT 1 FROM platform_user_roles pr
                  WHERE pr.user_id = ${userId}::uuid
                    AND pr.role IN ('PLATFORM_SUPPORT','PLATFORM_SUPER')
                )
              )
          ))
          OR
          (f.activity_id IS NULL AND f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM books b
            JOIN group_books gb ON gb.book_id = b.id
            JOIN group_members bm ON bm.group_id = gb.group_id AND bm.user_id = ${userId}::uuid
            JOIN groups bg ON bg.id = gb.group_id
            WHERE (b.content_file_id = f.id OR b.cover_file_id = f.id)
              AND bm.status = 'ACTIVE'::"GroupMemberStatus"
              AND bg.status = 'ACTIVE'::"GroupStatus"
          ))
          OR
          (f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM groups profile_group
            LEFT JOIN group_members profile_member ON profile_member.group_id = profile_group.id AND profile_member.user_id = ${userId}::uuid
            WHERE profile_group.cover_file_id = f.id
              AND profile_group.status = 'ACTIVE'::"GroupStatus"
              AND (profile_group.visibility = 'DISCOVERABLE'::"GroupVisibility" OR profile_member.status = 'ACTIVE'::"GroupMemberStatus")
          ))
          OR
          (f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM activities profile_activity
            LEFT JOIN activity_members profile_activity_member ON profile_activity_member.activity_id = profile_activity.id AND profile_activity_member.user_id = ${userId}::uuid
            LEFT JOIN groups profile_activity_group ON profile_activity_group.id = profile_activity.group_id
            LEFT JOIN group_members profile_group_member ON profile_group_member.group_id = profile_activity.group_id AND profile_group_member.user_id = ${userId}::uuid
            WHERE (profile_activity.cover_file_id = f.id OR f.id = ANY(profile_activity.overview_media_file_ids))
              AND (profile_activity.status IN ('PUBLISHED'::"ActivityStatus", 'ENDED'::"ActivityStatus", 'ARCHIVED'::"ActivityStatus")
                OR (profile_activity.status = 'DRAFT'::"ActivityStatus" AND profile_activity.owner_id = ${userId}::uuid))
              AND (profile_activity.group_id IS NULL AND profile_activity_member.status = 'ACTIVE'::"ActivityMemberStatus"
                OR profile_activity_group.status = 'ACTIVE'::"GroupStatus" AND profile_group_member.status = 'ACTIVE'::"GroupMemberStatus")
          ))
          OR
          (f.status = 'UPLOADED'::"FileStatus" AND f.owner_id = ${userId}::uuid
            AND m.status = 'ACTIVE'::"ActivityMemberStatus"
            AND (g.id IS NULL OR (g.status = 'ACTIVE'::"GroupStatus" AND gm.status = 'ACTIVE'::"GroupMemberStatus")))
          OR
          (f.status = 'BOUND'::"FileStatus" AND cs.status = 'VALID'::"SubmissionStatus"
            AND sv.version_no = cs.current_version
            AND (g.id IS NULL OR (g.status = 'ACTIVE'::"GroupStatus" AND gm.status = 'ACTIVE'::"GroupMemberStatus"))
            AND (g.id IS NULL OR EXISTS (
              SELECT 1 FROM group_members author_member
              WHERE author_member.group_id = g.id AND author_member.user_id = cs.user_id
                AND author_member.status = 'ACTIVE'::"GroupMemberStatus"))
            AND NOT EXISTS (
              SELECT 1 FROM content_reports blocked
              WHERE blocked.target_type = 'CHECKIN_SUBMISSION'
                AND blocked.target_id = cs.id
                AND blocked.status = 'RESOLVED'
                AND blocked.action IN ('HIDE', 'DELETE_SOFT'))
            AND CASE WHEN f.category = 'AUDIO'::"UploadCategory"
              THEN (cs.user_id = ${userId}::uuid OR
                (g.id IS NOT NULL AND gm.status = 'ACTIVE'::"GroupMemberStatus") OR
                (g.id IS NOT NULL AND gm.role IN ('OWNER'::"GroupRole", 'ADMIN'::"GroupRole")
                  AND gm.status = 'ACTIVE'::"GroupMemberStatus") OR
                (a.owner_id = ${userId}::uuid AND (m.status = 'ACTIVE'::"ActivityMemberStatus" OR g.id IS NOT NULL)))
              ELSE (cs.user_id = ${userId}::uuid OR
                (g.id IS NOT NULL AND gm.status = 'ACTIVE'::"GroupMemberStatus") OR
                (g.id IS NOT NULL AND gm.role IN ('OWNER'::"GroupRole", 'ADMIN'::"GroupRole")
                  AND gm.status = 'ACTIVE'::"GroupMemberStatus") OR
                (a.owner_id = ${userId}::uuid AND (m.status = 'ACTIVE'::"ActivityMemberStatus" OR g.id IS NOT NULL)) OR
                (ar.allow_view_others AND (g.id IS NULL AND m.status = 'ACTIVE'::"ActivityMemberStatus"
                  OR g.id IS NOT NULL AND gm.status = 'ACTIVE'::"GroupMemberStatus")))
            END)
          OR
          (f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM checkin_review_files rf
            JOIN checkin_reviews rr ON rr.id = rf.review_id
            JOIN checkin_submissions rs ON rs.id = rr.submission_id
            JOIN activities ra ON ra.id = rs.activity_id
            LEFT JOIN activity_rules rar ON rar.activity_id = ra.id
            LEFT JOIN activity_members ram ON ram.activity_id = ra.id AND ram.user_id = ${userId}::uuid
            LEFT JOIN groups rg ON rg.id = ra.group_id
            LEFT JOIN group_members rgm ON rgm.group_id = ra.group_id AND rgm.user_id = ${userId}::uuid
            WHERE rf.file_id = f.id
              AND rr.deleted_at IS NULL
              AND rs.status = 'VALID'::"SubmissionStatus"
              AND ra.type = 'CHECKIN'::"ActivityType"
              AND (rg.id IS NULL OR (rg.status = 'ACTIVE'::"GroupStatus" AND rgm.status = 'ACTIVE'::"GroupMemberStatus"))
              AND (
                rs.user_id = ${userId}::uuid
                OR ra.owner_id = ${userId}::uuid
                OR (rgm.role IN ('OWNER'::"GroupRole", 'ADMIN'::"GroupRole") AND rgm.status = 'ACTIVE'::"GroupMemberStatus")
                OR (rg.id IS NOT NULL AND rgm.status = 'ACTIVE'::"GroupMemberStatus")
                OR (rar.allow_view_others AND (rg.id IS NULL AND ram.status = 'ACTIVE'::"ActivityMemberStatus"
                  OR rg.id IS NOT NULL AND rgm.status = 'ACTIVE'::"GroupMemberStatus"))
              )
          ))
          OR
          (f.status = 'BOUND'::"FileStatus" AND EXISTS (
            SELECT 1 FROM checkin_comment_files cf
            JOIN checkin_comments cc ON cc.id = cf.comment_id
            JOIN checkin_submissions cs2 ON cs2.id = cc.submission_id
            JOIN activities ca ON ca.id = cs2.activity_id
            LEFT JOIN activity_rules car ON car.activity_id = ca.id
            LEFT JOIN activity_members cam ON cam.activity_id = ca.id AND cam.user_id = ${userId}::uuid
            LEFT JOIN groups cg ON cg.id = ca.group_id
            LEFT JOIN group_members cgm ON cgm.group_id = ca.group_id AND cgm.user_id = ${userId}::uuid
            WHERE cf.file_id = f.id
              AND cc.deleted_at IS NULL
              AND cs2.status = 'VALID'::"SubmissionStatus"
              AND ca.type = 'CHECKIN'::"ActivityType"
              AND (cg.id IS NULL OR (cg.status = 'ACTIVE'::"GroupStatus" AND cgm.status = 'ACTIVE'::"GroupMemberStatus"))
              AND (
                cs2.user_id = ${userId}::uuid
                OR ca.owner_id = ${userId}::uuid
                OR (cgm.role IN ('OWNER'::"GroupRole", 'ADMIN'::"GroupRole") AND cgm.status = 'ACTIVE'::"GroupMemberStatus")
                OR (cg.id IS NOT NULL AND cgm.status = 'ACTIVE'::"GroupMemberStatus")
                OR (car.allow_view_others AND (cg.id IS NULL AND cam.status = 'ACTIVE'::"ActivityMemberStatus"
                  OR cg.id IS NOT NULL AND cgm.status = 'ACTIVE'::"GroupMemberStatus"))
              )
          ))
        )
    `;
    if (!rows[0] || rows[0].deletedAt) throw hidden();
    if (
      !['UPLOADED', 'BOUND'].includes(rows[0].status) ||
      rows[0].auditStatus === 'REJECTED' ||
      (rows[0].auditStatus === 'PENDING' && rows[0].ownerId !== userId)
    )
      throw hidden();
    // Legacy manual PASSED decisions are not proof of a WeChat media pass.
    if (
      rows[0].ownerId !== userId &&
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live'
    ) {
      const approved = await this.db.$queryRaw<Array<{ id: string }>>`
        SELECT r.file_id AS id FROM wechat_media_reviews r
        WHERE r.file_id = ${id}::uuid AND r.state = 'PASSED'
          AND r.object_key = ${rows[0].objectKey}
          AND r.etag IS NOT DISTINCT FROM ${rows[0].etag}
        LIMIT 1
      `;
      if (!approved[0]) throw hidden();
    }
    return rows[0];
  }

  async metadata(id: string, userId: string) {
    const file = await this.ownedUploaded(id, userId);
    return {
      id: file.id,
      activityId: file.activityId,
      originalName: displayFilename(
        file,
        userId,
        this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
      ),
      mimeType: file.mimeType,
      sizeBytes: Number(file.sizeBytes),
      category: file.category,
      status: file.status,
      auditStatus: file.auditStatus,
      uploadedAt: file.uploadedAt,
      videoDurationMs: file.videoDurationMs,
      audioDurationMs: file.audioDurationMs,
      coverStatus: file.coverStatus,
    };
  }

  async coverAccess(id: string, userId: string) {
    const file = await this.ownedUploaded(id, userId);
    if (file.category !== 'VIDEO' || file.coverStatus !== 'READY') throw conflict();
    const processing = await this.db.videoProcessingJob.findUnique({ where: { fileId: id } });
    if (!processing?.coverObjectKey) throw conflict();
    const object = await this.storage.head(processing.coverObjectKey);
    if (!object || object.mimeType !== 'image/png' || object.sizeBytes > 5 * 1024 * 1024)
      throw conflict();
    return {
      ...this.storage.accessUrl(processing.coverObjectKey, file.id, 'PREVIEW', 'image/png'),
      mode: FileAccessMode.PREVIEW,
    };
  }

  async access(id: string, userId: string, mode: FileAccessMode, requestId = 'unknown') {
    const file = await this.ownedUploaded(id, userId);
    if (
      mode === FileAccessMode.PREVIEW &&
      !['IMAGE', 'DOCUMENT', 'VIDEO', 'AUDIO'].includes(file.category)
    )
      throw conflict();
    if (
      mode === FileAccessMode.PREVIEW &&
      file.category === 'DOCUMENT' &&
      file.mimeType !== 'application/pdf'
    )
      throw conflict();
    const object = await this.storage.head(file.objectKey);
    if (
      !object ||
      object.sizeBytes !== Number(file.sizeBytes) ||
      object.mimeType.toLowerCase() !== file.mimeType.toLowerCase() ||
      (file.etag && object.etag && file.etag !== object.etag)
    )
      throw conflict();
    const grant = this.storage.accessUrl(file.objectKey, file.id, mode, file.mimeType);
    if (file.category === 'AUDIO')
      await this.audit.write({
        actorId: userId,
        action: 'AUDIO_ACCESS_GRANTED',
        targetType: 'File',
        targetId: file.id,
        requestId,
      });
    return { ...grant, mode };
  }
}
