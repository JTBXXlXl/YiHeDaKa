import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GroupMemberStatus, GroupRole, GroupStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { displayFilename } from '../file/filename-display.policy';
import type {
  GroupMemberCheckinDetailDto,
  GroupMemberCheckinPageDto,
  GroupMemberCheckinQueryDto,
} from './group-member-checkin.dto';

const SLICE_NOTICE = '录音播放需逐项申请短期地址';
const notFound = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () =>
  new AppException(ErrorCode.FORBIDDEN, '仅圈主或管理员可查看成员打卡', HttpStatus.FORBIDDEN);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

function parseDay(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid('日期须为 YYYY-MM-DD');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw invalid('日期无效');
  }
  return date;
}

type AudioFile = {
  category: string;
  status: string;
  deletedAt: Date | null;
  auditStatus: string;
  audioDurationMs: number | null;
  objectKey: string;
  etag: string | null;
  wechatReview: { state: string; objectKey: string; etag: string | null } | null;
};
function approvedMedia(file: AudioFile, live: boolean): boolean {
  return file.status === 'BOUND' && !file.deletedAt && (!live || (
    file.auditStatus === 'PASSED' &&
    file.wechatReview?.state === 'PASSED' &&
    file.wechatReview.objectKey === file.objectKey &&
    file.wechatReview.etag === file.etag
  ));
}
function playableAudio(file: AudioFile, live: boolean): boolean {
  return (
    file.category === 'AUDIO' &&
    file.status === 'BOUND' &&
    file.auditStatus === 'PASSED' &&
    approvedMedia(file, live) &&
    Number.isSafeInteger(file.audioDurationMs) &&
    file.audioDurationMs !== null &&
    file.audioDurationMs > 0 &&
    file.audioDurationMs <= 600000
  );
}
function audioSummary(files: Array<{ file: AudioFile }>, live: boolean) {
  const audio = files.filter(({ file }) => playableAudio(file, live));
  return {
    recordingCount: audio.length,
    totalAudioDurationMs: audio.reduce((sum, { file }) => sum + (file.audioDurationMs ?? 0), 0),
  };
}

@Injectable()
export class GroupMemberCheckinService {
  constructor(
    private readonly db: PrismaService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private liveForOther(requesterId: string, targetUserId: string): boolean {
    return requesterId !== targetUserId &&
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live';
  }

  /** D5：OWNER/ADMIN；独立于 allowViewOthers。 */
  private async assertOwnerAdmin(groupId: string, requesterId: string) {
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    if (!group) throw notFound();
    if (group.status === GroupStatus.DISSOLVED) throw forbidden();
    const member = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: requesterId } },
    });
    if (
      !member ||
      member.status !== GroupMemberStatus.ACTIVE ||
      (member.role !== GroupRole.OWNER && member.role !== GroupRole.ADMIN)
    ) {
      throw forbidden();
    }
    return group;
  }

  /** D6：目标用户须有本群成员关系；以当前保存的入群区间约束可见记录。 */
  private async assertTargetWasMember(groupId: string, targetUserId: string) {
    const membership = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: targetUserId } },
    });
    if (!membership) throw notFound();
    return membership;
  }

  async list(
    requesterId: string,
    groupId: string,
    targetUserId: string,
    query: GroupMemberCheckinQueryDto,
  ): Promise<GroupMemberCheckinPageDto> {
    await this.assertOwnerAdmin(groupId, requesterId);
    const membership = await this.assertTargetWasMember(groupId, targetUserId);

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const from = query.from ? parseDay(query.from) : undefined;
    const to = query.to ? parseDay(query.to) : undefined;
    if (from && to && (to < from || to.getTime() - from.getTime() > 366 * 86_400_000)) {
      throw invalid('日期范围无效或超过 366 天');
    }

    const where: Prisma.CheckinSubmissionWhereInput = {
      userId: targetUserId,
      submittedAt: {
        gte: membership.joinedAt,
        ...(membership.leftAt ? { lte: membership.leftAt } : {}),
      },
      activity: {
        groupId,
        ...(query.activityId ? { id: query.activityId } : {}),
      },
      ...(query.status ? { status: query.status } : {}),
      ...(from || to
        ? {
            targetDate: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    };

    // Match the current version only. A historical version's book must not make
    // a submission appear in a filtered result after the user edits it.
    let filteredTotal: number | undefined;
    let filteredIds: string[] | undefined;
    if (query.bookId) {
      let predicate = Prisma.sql`FROM checkin_submissions s
        JOIN activities a ON a.id=s.activity_id
        JOIN checkin_submission_versions v ON v.submission_id=s.id AND v.version_no=s.current_version
        WHERE s.user_id=${targetUserId}::uuid AND a.group_id=${groupId}::uuid
          AND s.submitted_at >= ${membership.joinedAt}
          AND v.book_id=${query.bookId}::uuid`;
      if (membership.leftAt)
        predicate = Prisma.sql`${predicate} AND s.submitted_at <= ${membership.leftAt}`;
      if (query.activityId)
        predicate = Prisma.sql`${predicate} AND s.activity_id=${query.activityId}::uuid`;
      if (query.status)
        predicate = Prisma.sql`${predicate} AND s.status=${query.status}::"SubmissionStatus"`;
      if (from) predicate = Prisma.sql`${predicate} AND s.target_date >= ${from}::date`;
      if (to) predicate = Prisma.sql`${predicate} AND s.target_date <= ${to}::date`;
      const count = await this.db.$queryRaw<
        Array<{ n: number }>
      >`SELECT count(*)::int AS n ${predicate}`;
      const ids = await this.db.$queryRaw<
        Array<{ id: string }>
      >`SELECT s.id ${predicate} ORDER BY s.submitted_at DESC,s.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      filteredTotal = count[0]?.n ?? 0;
      filteredIds = ids.map((item) => item.id);
    }

    const findRows = (filter: Prisma.CheckinSubmissionWhereInput, skip: number) =>
      this.db.checkinSubmission.findMany({
        where: filter,
        include: {
          activity: { select: { id: true, title: true } },
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            include: {
              files: { include: { file: { include: { wechatReview: true } } }, orderBy: { position: 'asc' } },
            },
          },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      });
    const [total, rows] = filteredIds
      ? [filteredTotal ?? 0, await findRows({ id: { in: filteredIds } }, 0)]
      : await this.db.$transaction([
          this.db.checkinSubmission.count({ where }),
          findRows(where, (page - 1) * pageSize),
        ]);

    return {
      items: rows.map((row) => {
        const version = row.versions[0];
        const files = version?.files ?? [];
        const live = this.liveForOther(requesterId, row.userId);
        const text = version?.contentText ?? '';
        return {
          submissionId: row.id,
          activityId: row.activity.id,
          activityTitle: row.activity.title,
          bookId: version?.bookId ?? null,
          bookTitle: version?.bookTitle ?? null,
          targetDate: row.targetDate.toISOString().slice(0, 10),
          submittedAt: row.submittedAt,
          status: row.status,
          ...audioSummary(files, live),
          hasText: Boolean(text && text.trim()),
          hasImages: files.some((f) => f.file.category === 'IMAGE' && approvedMedia(f.file, live)),
          summaryText: [...text].slice(0, 120).join('') || null,
          audioAvailable: row.status === 'VALID' && audioSummary(files, live).recordingCount > 0,
        };
      }),
      total,
      page,
      pageSize,
      targetUserId,
      notice: SLICE_NOTICE,
    };
  }

  async detail(
    requesterId: string,
    groupId: string,
    submissionId: string,
  ): Promise<GroupMemberCheckinDetailDto> {
    await this.assertOwnerAdmin(groupId, requesterId);

    const row = await this.db.checkinSubmission.findUnique({
      where: { id: submissionId },
      include: {
        activity: { select: { id: true, title: true, groupId: true, ownerId: true } },
        versions: {
          orderBy: { versionNo: 'desc' },
          take: 1,
          include: {
            location: true,
            files: {
              orderBy: { position: 'asc' },
              include: { file: { include: { wechatReview: true } } },
            },
          },
        },
      },
    });

    if (!row || row.activity.groupId !== groupId) throw notFound();
    // 禁止个人活动（groupId null）经此接口泄露 — 已由 groupId 匹配保证
    const membership = await this.assertTargetWasMember(groupId, row.userId);
    if (
      row.submittedAt < membership.joinedAt ||
      (membership.leftAt && row.submittedAt > membership.leftAt)
    ) {
      throw notFound();
    }

    const version = row.versions[0];
    if (!version) throw notFound();
    const live = this.liveForOther(requesterId, row.userId);

    // Only expose current valid, usable audio IDs. The signed URL is granted by
    // a separate object-level authorization path and never appears in detail.
    const audios =
      row.status === 'VALID'
        ? version.files
            .filter(({ file }) => playableAudio(file, live))
            .map(({ file }) => ({
              fileId: file.id,
              durationMs: file.audioDurationMs ?? 0,
              canPlay: true,
            }))
        : [];
    const files = version.files
      .filter(({ file }) => file.category !== 'AUDIO' && approvedMedia(file, live))
      .map(({ file }) => ({
        id: file.id,
        originalName: displayFilename(
          file,
          requesterId,
          this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
        ),
        mimeType: file.mimeType,
        sizeBytes: Number(file.sizeBytes),
        category: file.category,
        status: file.status,
      }));

    return {
      submissionId: row.id,
      activityId: row.activity.id,
      activityTitle: row.activity.title,
      userId: row.userId,
      targetDate: row.targetDate.toISOString().slice(0, 10),
      submittedAt: row.submittedAt,
      status: row.status,
      currentVersion: row.currentVersion,
      contentText: version.contentText,
      bookId: version.bookId,
      bookTitle: version.bookTitle,
      ...audioSummary(version.files, live),
      audios,
      files,
      locationName: version.location?.name ?? null,
      audioAvailable: audios.length > 0,
      notice: SLICE_NOTICE,
    };
  }
}
