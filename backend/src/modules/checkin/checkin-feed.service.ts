import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { CheckinFeedQueryDto } from './checkin-feed.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '活动不存在', HttpStatus.NOT_FOUND);

const groupHidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '圈子不存在', HttpStatus.NOT_FOUND);

function relativeTime(at: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes}分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时前`;
  return `${Math.floor(hours / 24)}天前`;
}

@Injectable()
export class CheckinFeedService {
  constructor(
    private readonly db: PrismaService,
    private readonly avatars: AvatarUrlPresenter,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  private visibleMedia(
    file: {
      status: string;
      deletedAt: Date | null;
      auditStatus: string;
      objectKey: string;
      etag: string | null;
      wechatReview: { state: string; objectKey: string; etag: string | null } | null;
    },
    ownerId: string,
    viewerId: string | null,
  ): boolean {
    if (file.deletedAt || file.status !== 'BOUND' || file.auditStatus === 'REJECTED') return false;
    if (ownerId === viewerId) return true;
    if (file.auditStatus !== 'PASSED') return false;
    if (this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live') return true;
    return (
      file.wechatReview?.state === 'PASSED' &&
      file.wechatReview.objectKey === file.objectKey &&
      file.wechatReview.etag === file.etag
    );
  }

  async list(activityId: string, viewerId: string, query: CheckinFeedQueryDto, today: boolean) {
    const activity = await this.db.activity.findUnique({
      where: { id: activityId },
      include: {
        rule: true,
        members: { where: { userId: viewerId } },
        group: { include: { members: { where: { userId: viewerId } } } },
      },
    });
    if (!activity || activity.type !== 'CHECKIN') throw hidden();
    const groupMember = activity.group?.members[0];
    const groupActive = activity.group?.status === 'ACTIVE' && groupMember?.status === 'ACTIVE';
    const activityActive = activity.members[0]?.status === 'ACTIVE';
    if (activity.group ? !groupActive : !activityActive) throw hidden();

    const canSeeOthers = activity.group
      ? true
      : activity.ownerId === viewerId || activity.rule?.allowViewOthers === true;
    const now = new Date();
    const businessDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: activity.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const hiddenRows = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT DISTINCT s.id FROM checkin_submissions s JOIN content_reports h ON
        h.target_type='CHECKIN_SUBMISSION' AND h.target_id=s.id
      WHERE s.activity_id=${activityId}::uuid AND h.status='RESOLVED' AND h.action IN ('HIDE','DELETE_SOFT')`;
    const hiddenIds = hiddenRows.map((row) => row.id);
    const where: Prisma.CheckinSubmissionWhereInput = {
      activityId,
      status: 'VALID',
      ...(hiddenIds.length ? { OR: [{ id: { notIn: hiddenIds } }, { userId: viewerId }] } : {}),
      ...(today ? { targetDate: new Date(`${businessDate}T00:00:00.000Z`) } : {}),
      ...(canSeeOthers
        ? activity.group
          ? { user: { groupMembers: { some: { groupId: activity.groupId!, status: 'ACTIVE' } } } }
          : {}
        : { userId: viewerId }),
    };
    const [total, rows] = await this.db.$transaction([
      this.db.checkinSubmission.count({ where }),
      this.db.checkinSubmission.findMany({
        where,
        include: {
          user: { select: { nickname: true, avatarUrl: true } },
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            include: {
              files: {
                include: {
                  file: {
                    select: {
                      category: true,
                      status: true,
                      deletedAt: true,
                      auditStatus: true,
                      objectKey: true,
                      etag: true,
                      wechatReview: { select: { state: true, objectKey: true, etag: true } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const ids = rows.map((row) => row.id);
    const counts = ids.length
      ? await this.db.$queryRaw<
          Array<{ id: string; likeCount: number; commentCount: number; reviewCount: number }>
        >`
          SELECT s.id,
            (SELECT count(*)::int FROM checkin_likes l WHERE l.submission_id=s.id) AS "likeCount",
            (SELECT count(*)::int FROM checkin_comments c WHERE c.submission_id=s.id AND c.deleted_at IS NULL
              AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))) AS "commentCount",
            (SELECT count(*)::int FROM checkin_reviews rv WHERE rv.submission_id=s.id AND rv.deleted_at IS NULL) AS "reviewCount"
          FROM checkin_submissions s WHERE s.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
      : [];
    const countById = new Map(counts.map((item) => [item.id, item]));
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.user.avatarUrl));
    return {
      items: rows.map((row, index) => ({
        id: row.id,
        userId: row.userId,
        nickname: row.user.nickname,
        avatarUrl: avatarUrls[index] ?? null,
        title: hiddenIds.includes(row.id) ? '已屏蔽' : (row.versions[0]?.title ?? '打卡'),
        summaryText: hiddenIds.includes(row.id)
          ? ''
          : [...(row.versions[0]?.contentText ?? '')].slice(0, 80).join(''),
        mediaTypes: hiddenIds.includes(row.id)
          ? []
          : [
              ...new Set(
                row.versions[0]?.files
                  .filter(({ file }) => this.visibleMedia(file, row.userId, viewerId))
                  .map(({ file }) => file.category) ?? [],
              ),
            ],
        targetDate: row.targetDate.toISOString().slice(0, 10),
        submittedAt: row.submittedAt,
        relativeTime: relativeTime(row.submittedAt, now),
        likeCount: countById.get(row.id)?.likeCount ?? 0,
        commentCount: countById.get(row.id)?.commentCount ?? 0,
        reviewCount: countById.get(row.id)?.reviewCount ?? 0,
        activityId,
        activityTitle: activity.title,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      businessDate,
    };
  }

  async listByGroup(
    groupId: string,
    viewerId: string | null,
    query: CheckinFeedQueryDto,
    today: boolean,
  ) {
    const guest = !viewerId;
    const group = await this.db.group.findUnique({
      where: { id: groupId },
      include: {
        members: { where: { userId: viewerId ?? '00000000-0000-0000-0000-000000000000' } },
        completionRule: true,
      },
    });
    const member = group?.members[0];
    if (
      !group ||
      group.status !== 'ACTIVE' ||
      (guest ? group.visibility !== 'DISCOVERABLE' : member?.status !== 'ACTIVE')
    )
      throw groupHidden();

    const timezone = group.completionRule?.timezone || 'Asia/Shanghai';
    const now = new Date();
    const businessDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    const hiddenRows = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT DISTINCT s.id FROM checkin_submissions s
      JOIN activities a ON a.id = s.activity_id
      JOIN content_reports h ON h.target_type='CHECKIN_SUBMISSION' AND h.target_id=s.id
      WHERE a.group_id=${groupId}::uuid AND a.type='CHECKIN'
        AND h.status='RESOLVED' AND h.action IN ('HIDE','DELETE_SOFT')`;
    const hiddenIds = hiddenRows.map((row) => row.id);

    const visibility: Prisma.CheckinSubmissionWhereInput = {
      user: { groupMembers: { some: { groupId, status: 'ACTIVE' } } },
    };
    const where: Prisma.CheckinSubmissionWhereInput = {
      status: 'VALID',
      activity: {
        groupId,
        type: 'CHECKIN',
        ...(guest ? { status: { in: ['PUBLISHED', 'ENDED'] } } : {}),
      },
      ...(today ? { targetDate: new Date(`${businessDate}T00:00:00.000Z`) } : {}),
      AND: [
        visibility,
        ...(hiddenIds.length
          ? [
              guest
                ? { id: { notIn: hiddenIds } }
                : { OR: [{ id: { notIn: hiddenIds } }, { userId: viewerId }] },
            ]
          : []),
      ],
    };

    const [total, rows] = await this.db.$transaction([
      this.db.checkinSubmission.count({ where }),
      this.db.checkinSubmission.findMany({
        where,
        include: {
          user: { select: { nickname: true, avatarUrl: true } },
          activity: { select: { id: true, title: true } },
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            include: {
              files: {
                include: {
                  file: {
                    select: {
                      category: true,
                      status: true,
                      deletedAt: true,
                      auditStatus: true,
                      objectKey: true,
                      etag: true,
                      wechatReview: { select: { state: true, objectKey: true, etag: true } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    const ids = rows.map((row) => row.id);
    const counts = ids.length
      ? await this.db.$queryRaw<
          Array<{ id: string; likeCount: number; commentCount: number; reviewCount: number }>
        >`
          SELECT s.id,
            (SELECT count(*)::int FROM checkin_likes l WHERE l.submission_id=s.id) AS "likeCount",
            (SELECT count(*)::int FROM checkin_comments c WHERE c.submission_id=s.id AND c.deleted_at IS NULL
              AND (c.root_id IS NULL OR EXISTS (SELECT 1 FROM checkin_comments r WHERE r.id=c.root_id AND r.deleted_at IS NULL))) AS "commentCount",
            (SELECT count(*)::int FROM checkin_reviews rv WHERE rv.submission_id=s.id AND rv.deleted_at IS NULL) AS "reviewCount"
          FROM checkin_submissions s WHERE s.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
      : [];
    const countById = new Map(counts.map((item) => [item.id, item]));
    const avatarUrls = await this.avatars.presentMany(rows.map((row) => row.user.avatarUrl));
    return {
      items: rows.map((row, index) => ({
        id: row.id,
        userId: guest ? '' : row.userId,
        nickname: row.user.nickname,
        avatarUrl: avatarUrls[index] ?? null,
        title: hiddenIds.includes(row.id) ? '已屏蔽' : (row.versions[0]?.title ?? '打卡'),
        summaryText:
          guest || hiddenIds.includes(row.id)
            ? ''
            : [...(row.versions[0]?.contentText ?? '')].slice(0, 80).join(''),
        mediaTypes:
          guest || hiddenIds.includes(row.id)
            ? []
            : [
                ...new Set(
                  row.versions[0]?.files
                    .filter(({ file }) => this.visibleMedia(file, row.userId, viewerId))
                    .map(({ file }) => file.category) ?? [],
                ),
              ],
        targetDate: row.targetDate.toISOString().slice(0, 10),
        submittedAt: row.submittedAt,
        relativeTime: relativeTime(row.submittedAt, now),
        likeCount: countById.get(row.id)?.likeCount ?? 0,
        commentCount: countById.get(row.id)?.commentCount ?? 0,
        reviewCount: countById.get(row.id)?.reviewCount ?? 0,
        activityId: row.activity.id,
        activityTitle: row.activity.title,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      businessDate,
    };
  }
}
