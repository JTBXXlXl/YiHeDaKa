import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { displayFilename } from '../file/filename-display.policy';
import { presentLocation } from '../location/location.policy';
import {
  HistoryScope,
  type HistoryDaysQueryDto,
  type HistoryPageQueryDto,
  type HistoryVersionPageQueryDto,
} from './checkin-history.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '记录不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '历史查询参数无效', HttpStatus.BAD_REQUEST);
const versionInclude = {
  location: true,
  files: {
    orderBy: { position: 'asc' },
    include: { file: { include: { videoProcessing: true, wechatReview: true } } },
  },
} as const satisfies Prisma.CheckinSubmissionVersionInclude;

type FullVersion = Prisma.CheckinSubmissionVersionGetPayload<{ include: typeof versionInclude }>;

function parseDay(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid();
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw invalid();
  return date;
}

@Injectable()
export class CheckinHistoryService {
  constructor(
    private readonly db: PrismaService,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private mediaVisible(file: FullVersion['files'][number]['file'], viewerId: string, ownerId: string) {
    if (file.deletedAt || file.status !== 'BOUND') return false;
    if (
      viewerId === ownerId ||
      this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live'
    )
      return true;
    return (
      file.auditStatus === 'PASSED' &&
      file.wechatReview?.state === 'PASSED' &&
      file.wechatReview.objectKey === file.objectKey &&
      file.wechatReview.etag === file.etag
    );
  }

  private where(
    userId: string,
    scope: HistoryScope,
    activityId?: string,
    targetDate?: Prisma.DateTimeFilter,
  ): Prisma.CheckinSubmissionWhereInput {
    const activeActivity: Prisma.ActivityWhereInput = {
      AND: [
        {
          OR: [
            { groupId: null, members: { some: { userId, status: 'ACTIVE' } } },
            {
              group: { is: { status: 'ACTIVE', members: { some: { userId, status: 'ACTIVE' } } } },
            },
          ],
        },
        {
          OR: [
            { ownerId: userId },
            { groupId: { not: null } },
            { rule: { is: { allowViewOthers: true } } },
          ],
        },
      ],
    };
    return {
      contentReports: {
        none: {
          targetType: 'CHECKIN_SUBMISSION',
          status: 'RESOLVED',
          action: { in: ['HIDE', 'DELETE_SOFT'] },
        },
      },
      ...(activityId ? { activityId } : {}),
      ...(targetDate ? { targetDate } : {}),
      ...(scope === HistoryScope.OWN
        ? { userId }
        : { OR: [{ userId }, { status: 'VALID', activity: { is: activeActivity } }] }),
    };
  }

  private allowed(
    row: {
      userId: string;
      status: string;
      activity: {
        ownerId: string;
        rule: { allowViewOthers: boolean } | null;
        members: Array<{ status: string }>;
        group: { status: string; members: Array<{ status: string; role: string }> } | null;
      };
    },
    viewerId: string,
  ): boolean {
    if (row.userId === viewerId) return true;
    if (row.status !== 'VALID') return false;
    if (
      row.activity.group &&
      (row.activity.group.status !== 'ACTIVE' || row.activity.group.members[0]?.status !== 'ACTIVE')
    )
      return false;
    if (!row.activity.group && row.activity.members[0]?.status !== 'ACTIVE') return false;
    return (
      row.activity.ownerId === viewerId ||
      Boolean(row.activity.group) ||
      row.activity.rule?.allowViewOthers === true
    );
  }

  private projectVersion(
    version: FullVersion,
    viewerId: string,
    ownerId: string,
    activityOwnerId: string,
    submissionStatus: string,
    isGroup: boolean,
  ) {
    // The detail read already passed submission visibility. File access repeats
    // the current membership, version and file-state checks before issuing a URL.
    // This method is called only after the submission visibility check.
    // All active group members may access media in a visible group check-in.
    const canSeeAudio = isGroup || viewerId === ownerId || viewerId === activityOwnerId;
    const visibleFiles = version.files.filter(({ file }) => this.mediaVisible(file, viewerId, ownerId));
    const recording = canSeeAudio
      ? visibleFiles.find(({ file }) => file.category === 'AUDIO')?.file
      : undefined;
    const location = version.location
      ? presentLocation(
          {
            latitude:
              version.location.latitude === null ? null : Number(version.location.latitude),
            longitude:
              version.location.longitude === null ? null : Number(version.location.longitude),
            name: version.location.name,
            address: version.location.address,
            source: version.location.source,
            accuracyMeters:
              version.location.accuracyMeters === null
                ? null
                : Number(version.location.accuracyMeters),
            capturedAt: version.location.capturedAt,
          },
          {
            isOwner: viewerId === ownerId,
            isActivityOwner: viewerId === activityOwnerId,
            canViewSubmission: true,
          },
        )
      : null;
    return {
      id: version.id,
      versionNo: version.versionNo,
      changeType: version.changeType,
      changeReason: version.changeReason,
      createdAt: version.createdAt,
      contentText: version.contentText,
      title: version.title,
      bookId: version.bookId,
      bookTitle: version.bookTitle,
      audio: recording
        ? {
            fileId: recording.id,
            durationMs: recording.audioDurationMs ?? 0,
            canPlay:
              submissionStatus === 'VALID' &&
              recording.status === 'BOUND' &&
              recording.auditStatus === 'PASSED',
          }
        : null,
      files: visibleFiles
        .filter(({ file }) => file.category !== 'AUDIO' || canSeeAudio)
        .map(({ file }) => ({
          id: file.id,
          originalName: displayFilename(
            file,
            viewerId,
            this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
          ),
          mimeType: file.mimeType,
          sizeBytes: Number(file.sizeBytes),
          category: file.category,
          status: file.status,
          videoDurationMs: file.videoDurationMs,
          coverStatus: file.videoProcessing?.coverStatus ?? null,
        })),
      location,
    };
  }

  private async findReadable(id: string, viewerId: string) {
    const row = await this.db.checkinSubmission.findUnique({
      where: { id },
      include: {
        activity: {
          include: {
            rule: true,
            members: { where: { userId: viewerId } },
            group: { include: { members: { where: { userId: viewerId } } } },
          },
        },
      },
    });
    if (!row || !this.allowed(row, viewerId)) throw hidden();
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
    return row;
  }

  async days(userId: string, query: HistoryDaysQueryDto) {
    const from = query.from ? parseDay(query.from) : null;
    const to = query.to ? parseDay(query.to) : null;
    if (from && to && (to < from || to.getTime() - from.getTime() > 366 * 86_400_000))
      throw invalid();
    const where = this.where(
      userId,
      query.scope,
      query.activityId,
      from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined,
    );
    const rows = await this.db.checkinSubmission.groupBy({
      by: ['targetDate'],
      where,
      _count: { _all: true },
      _max: { submittedAt: true },
      orderBy: { targetDate: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize + 1,
    });
    return {
      items: rows.slice(0, query.pageSize).map((row) => ({
        date: row.targetDate.toISOString().slice(0, 10),
        recordCount: row._count._all,
        latestSubmittedAt: row._max.submittedAt,
      })),
      page: query.page,
      pageSize: query.pageSize,
      hasMore: rows.length > query.pageSize,
    };
  }

  async day(userId: string, date: string, query: HistoryPageQueryDto) {
    const where = this.where(userId, query.scope, query.activityId, { equals: parseDay(date) });
    const [total, rows] = await this.db.$transaction([
      this.db.checkinSubmission.count({ where }),
      this.db.checkinSubmission.findMany({
        where,
        include: {
          activity: { select: { ownerId: true, title: true, groupId: true } },
          versions: { orderBy: { versionNo: 'desc' }, take: 1, include: versionInclude },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => {
        const version = row.versions[0];
        const projected = version
          ? this.projectVersion(version, userId, row.userId, row.activity.ownerId, row.status, Boolean(row.activity.groupId))
          : null;
        return {
          id: row.id,
          activityId: row.activityId,
          activityTitle: row.activity.title,
          userId: row.userId,
          targetDate: date,
          submittedAt: row.submittedAt,
          status: row.status,
          currentVersion: row.currentVersion,
          summaryText: [...(version?.contentText ?? '')].slice(0, 120).join(''),
          title: version?.title ?? '打卡',
          fileCount: projected?.files.length ?? 0,
          thumbnailFileId:
            projected?.files.find((item) => item.category === 'IMAGE')?.id ?? null,
          locationName: projected?.location?.name ?? null,
          bookId: version?.bookId ?? null,
          bookTitle: version?.bookTitle ?? null,
          audio: projected?.audio ?? null,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async detail(userId: string, id: string) {
    const row = await this.findReadable(id, userId);
    const version = await this.db.checkinSubmissionVersion.findUnique({
      where: { submissionId_versionNo: { submissionId: id, versionNo: row.currentVersion } },
      include: versionInclude,
    });
    if (!version) throw hidden();
    return {
      id: row.id,
      activityId: row.activityId,
      activityTitle:
        row.activity.creationKey === 'personal-reading-v1' ? '个人读书打卡' : row.activity.title,
      personalReading: row.activity.creationKey === 'personal-reading-v1',
      userId: row.userId,
      targetDate: row.targetDate.toISOString().slice(0, 10),
      submittedAt: row.submittedAt,
      status: row.status,
      currentVersion: row.currentVersion,
      deletedAt: row.userId === userId ? row.deletedAt : null,
      deleteReason: row.userId === userId ? row.deleteReason : null,
      version: this.projectVersion(version, userId, row.userId, row.activity.ownerId, row.status, Boolean(row.activity.groupId)),
    };
  }

  async versions(userId: string, id: string, page: HistoryVersionPageQueryDto) {
    const row = await this.findReadable(id, userId);
    const [total, versions] = await this.db.$transaction([
      this.db.checkinSubmissionVersion.count({ where: { submissionId: id } }),
      this.db.checkinSubmissionVersion.findMany({
        where: { submissionId: id },
        include: versionInclude,
        orderBy: { versionNo: 'desc' },
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
    ]);
    return {
      items: versions.map((version) =>
        this.projectVersion(version, userId, row.userId, row.activity.ownerId, row.status, Boolean(row.activity.groupId)),
      ),
      total,
      page: page.page,
      pageSize: page.pageSize,
    };
  }

  async version(userId: string, id: string, versionNo: number) {
    const row = await this.findReadable(id, userId);
    const version = await this.db.checkinSubmissionVersion.findUnique({
      where: { submissionId_versionNo: { submissionId: id, versionNo } },
      include: versionInclude,
    });
    if (!version) throw hidden();
    return this.projectVersion(version, userId, row.userId, row.activity.ownerId, row.status, Boolean(row.activity.groupId));
  }
}
