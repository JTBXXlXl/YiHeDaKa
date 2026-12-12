import { HttpStatus, Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, type ActivityRule } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { activityBusinessDay, parseMakeupDay } from '../makeup/makeup-date.policy';
import { requiredDay, type DailySchedule } from './daily-fact.policy';
import {
  SummaryDimension,
  SummaryField,
  SummaryScope,
  SummarySort,
  type SaveSummaryPresetDto,
  type SummaryRangeDto,
  type SummaryTextDto,
} from './summary.dto';

const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '汇总范围或字段无效', HttpStatus.BAD_REQUEST);
const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '汇总资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () =>
  new AppException(ErrorCode.FORBIDDEN, '敏感字段无访问权限', HttpStatus.FORBIDDEN);
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '同名预设已存在且内容不同', HttpStatus.CONFLICT);
const key = (date: Date) => date.toISOString().slice(0, 10);
const utc = (date: string) => new Date(`${date}T00:00:00.000Z`);
const rate = (completed: number, required: number) =>
  required ? Number((completed / required).toFixed(4)) : 0;
const activitySelect = {
  id: true,
  ownerId: true,
  groupId: true,
  title: true,
  timezone: true,
  startAt: true,
  endAt: true,
  endedAt: true,
  status: true,
  type: true,
  rule: true,
  members: {
    where: { status: { not: 'PENDING' as const } },
    include: { user: { select: { nickname: true } } },
  },
} satisfies Prisma.ActivitySelect;
type SummaryActivity = Prisma.ActivityGetPayload<{ select: typeof activitySelect }>;
type SummaryMember = SummaryActivity['members'][number];
type Fact = {
  activityId: string;
  userId: string;
  statDate: Date;
  completed: boolean;
  validSubmissionCount: number;
  currentStreak: number;
  firstSubmittedAt: Date | null;
  lastSubmittedAt: Date | null;
};
type MemberRow = {
  userId: string;
  nickname: string | null;
  phoneMasked?: string | null;
  requiredDays: number;
  completedDays: number;
  submissionCount: number;
  completionRate: number;
  maxStreak: number;
  firstSubmittedAt: Date | null;
  lastSubmittedAt: Date | null;
  attachmentCount: number;
};

function schedule(activity: SummaryActivity, member: SummaryMember): DailySchedule {
  const stopped = ['ENDED', 'ARCHIVED'].includes(activity.status) ? activity.endedAt : null;
  const endAt = stopped && (!activity.endAt || stopped < activity.endAt) ? stopped : activity.endAt;
  const rule = activity.rule as ActivityRule;
  return {
    timezone: activity.timezone,
    startAt: activity.startAt,
    endAt,
    frequencyType: rule.frequencyType,
    weekdays: rule.weekdays,
    customDates: rule.customDates,
    dailyStartTime: rule.dailyStartTime,
    dailyEndTime: rule.dailyEndTime,
    joinedAt: member.joinedAt,
    leftAt: member.leftAt,
  };
}
function dates(from: string, to: string): string[] {
  parseMakeupDay(from);
  parseMakeupDay(to);
  const length = Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000) + 1;
  if (length < 1 || length > 366) throw invalid();
  return Array.from({ length }, (_, index) =>
    key(new Date(utc(from).getTime() + index * 86_400_000)),
  );
}
function page<T>(items: T[], query: SummaryRangeDto) {
  return {
    total: items.length,
    page: query.page,
    pageSize: query.pageSize,
    items: items.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
  };
}
function assertSort(value: SummarySort | undefined, allowed: SummarySort[]) {
  if (value && !allowed.includes(value)) throw invalid();
}

@Injectable()
export class SummaryService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async assertActivityExportAccess(
    actorId: string,
    id: string,
    from: string,
    to: string,
    includePhone: boolean,
    requestId?: string,
  ): Promise<void> {
    dates(from, to);
    const activity = await this.activity(actorId, id);
    await this.sensitive(actorId, activity, includePhone, requestId);
  }

  private async activity(actorId: string, id: string): Promise<SummaryActivity> {
    const activity = await this.db.activity.findFirst({
      where: { id, ownerId: actorId, type: 'CHECKIN', status: { not: 'DRAFT' } },
      select: activitySelect,
    });
    if (!activity?.rule) throw hidden();
    return activity;
  }
  private async group(actorId: string, id: string) {
    const group = await this.db.group.findFirst({
      where: {
        id,
        status: 'ACTIVE',
        members: { some: { userId: actorId, status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN'] } } },
      },
      select: { id: true, ownerId: true },
    });
    if (!group) throw hidden();
    return group;
  }
  private async sensitive(
    actorId: string,
    activity: SummaryActivity,
    requested: boolean,
    requestId?: string,
  ) {
    if (!requested) return false;
    if (activity.groupId) {
      const group = await this.db.group.findUnique({
        where: { id: activity.groupId },
        select: { ownerId: true },
      });
      if (group?.ownerId !== actorId) throw forbidden();
    } else if (activity.ownerId !== actorId) throw forbidden();
    if (requestId)
      await this.audit.write({
        actorId,
        action: 'SUMMARY_MASKED_PHONE_READ',
        targetType: 'ACTIVITY',
        targetId: activity.id,
        requestId,
      });
    return true;
  }
  private async data(
    activity: SummaryActivity,
    from: string,
    to: string,
    includePhone = false,
    memberId?: string,
  ) {
    const days = dates(from, to);
    const today = activityBusinessDay(new Date(), activity.timezone);
    const facts = await this.db.userActivityDailyStat.findMany({
      where: {
        activityId: activity.id,
        userId: memberId ?? { in: activity.members.map((member) => member.userId) },
        statDate: { gte: utc(from), lte: utc(to) },
      },
      select: {
        activityId: true,
        userId: true,
        statDate: true,
        completed: true,
        validSubmissionCount: true,
        currentStreak: true,
        firstSubmittedAt: true,
        lastSubmittedAt: true,
      },
    });
    const byFact = new Map(facts.map((fact) => [`${fact.userId}:${key(fact.statDate)}`, fact]));
    const submissions = await this.db.checkinSubmission.findMany({
      where: {
        activityId: activity.id,
        userId: memberId ?? { in: activity.members.map((member) => member.userId) },
        status: 'VALID',
        targetDate: { gte: utc(from), lte: utc(to) },
      },
      select: {
        id: true,
        userId: true,
        targetDate: true,
        currentVersion: true,
        versions: { select: { versionNo: true, _count: { select: { files: true } } } },
      },
    });
    const attachments = new Map<string, number>();
    for (const submission of submissions) {
      const item = `${submission.userId}:${key(submission.targetDate)}`;
      attachments.set(
        item,
        (attachments.get(item) ?? 0) +
          (submission.versions.find((v) => v.versionNo === submission.currentVersion)?._count
            .files ?? 0),
      );
    }
    const memberRows: MemberRow[] = [];
    const phoneByUser = new Map<string, string>();
    if (includePhone) {
      const bindings = await this.db.userPhoneBinding.findMany({
        where: { userId: { in: activity.members.map((m) => m.userId) }, status: 'ACTIVE' },
        select: { userId: true, phoneMasked: true },
      });
      for (const binding of bindings) phoneByUser.set(binding.userId, binding.phoneMasked);
    }
    const dateRows = new Map(
      days.map((day) => [
        day,
        {
          date: day,
          requiredMembers: 0,
          completedMembers: 0,
          incompleteMembers: 0,
          submissionCount: 0,
          attachmentCount: 0,
        },
      ]),
    );
    for (const member of activity.members) {
      if (memberId && member.userId !== memberId) continue;
      const joined = activityBusinessDay(member.joinedAt ?? activity.startAt, activity.timezone);
      const left = member.leftAt ? activityBusinessDay(member.leftAt, activity.timezone) : null;
      if (joined > to || (left && left < from)) continue;
      const rule = schedule(activity, member);
      let requiredDays = 0;
      let completedDays = 0;
      let submissionCount = 0;
      let maxStreak = 0;
      let attachmentCount = 0;
      let firstSubmittedAt: Date | null = null;
      let lastSubmittedAt: Date | null = null;
      for (const day of days) {
        const required = day <= today && requiredDay(rule, day);
        const fact: Fact | undefined = byFact.get(`${member.userId}:${day}`);
        const completed = required && !!fact?.completed;
        const row = dateRows.get(day)!;
        if (required) {
          requiredDays++;
          row.requiredMembers++;
          if (completed) {
            completedDays++;
            row.completedMembers++;
          } else row.incompleteMembers++;
        }
        submissionCount += fact?.validSubmissionCount ?? 0;
        row.submissionCount += fact?.validSubmissionCount ?? 0;
        maxStreak = Math.max(maxStreak, fact?.currentStreak ?? 0);
        const files = attachments.get(`${member.userId}:${day}`) ?? 0;
        attachmentCount += files;
        row.attachmentCount += files;
        if (
          fact?.firstSubmittedAt &&
          (!firstSubmittedAt || fact.firstSubmittedAt < firstSubmittedAt)
        )
          firstSubmittedAt = fact.firstSubmittedAt;
        if (fact?.lastSubmittedAt && (!lastSubmittedAt || fact.lastSubmittedAt > lastSubmittedAt))
          lastSubmittedAt = fact.lastSubmittedAt;
      }
      memberRows.push({
        userId: member.userId,
        nickname: member.user.nickname,
        ...(includePhone ? { phoneMasked: phoneByUser.get(member.userId) ?? null } : {}),
        requiredDays,
        completedDays,
        submissionCount,
        completionRate: rate(completedDays, requiredDays),
        maxStreak,
        firstSubmittedAt,
        lastSubmittedAt,
        attachmentCount,
      });
    }
    return {
      members: memberRows,
      dates: [...dateRows.values()].map((row) => ({
        ...row,
        completionRate: rate(row.completedMembers, row.requiredMembers),
      })),
    };
  }

  async overview(actorId: string, id: string, query: SummaryRangeDto) {
    const activity = await this.activity(actorId, id);
    const data = await this.data(activity, query.from, query.to, false, query.memberId);
    const requiredDays = data.members.reduce((s, m) => s + m.requiredDays, 0);
    const completedDays = data.members.reduce((s, m) => s + m.completedDays, 0);
    return {
      participantCount: data.members.length,
      requiredDays,
      completedDays,
      completionRate: rate(completedDays, requiredDays),
      submissionCount: data.members.reduce((s, m) => s + m.submissionCount, 0),
      attachmentCount: data.members.reduce((s, m) => s + m.attachmentCount, 0),
      maxStreak: Math.max(0, ...data.members.map((m) => m.maxStreak)),
    };
  }
  async byMember(actorId: string, id: string, query: SummaryRangeDto, requestId: string) {
    assertSort(query.sort, [
      SummarySort.COMPLETED_DESC,
      SummarySort.COMPLETED_ASC,
      SummarySort.SUBMISSIONS_DESC,
      SummarySort.NAME_ASC,
    ]);
    const activity = await this.activity(actorId, id);
    const includePhone = await this.sensitive(
      actorId,
      activity,
      !!query.includeMaskedPhone,
      requestId,
    );
    const data = await this.data(activity, query.from, query.to, includePhone, query.memberId);
    let items = query.memberId
      ? data.members.filter((m) => m.userId === query.memberId)
      : data.members;
    if (query.incompleteOnly) items = items.filter((m) => m.requiredDays > m.completedDays);
    const sort = query.sort ?? SummarySort.COMPLETED_DESC;
    items.sort((a, b) => {
      const value =
        sort === SummarySort.COMPLETED_ASC
          ? a.completedDays - b.completedDays
          : sort === SummarySort.SUBMISSIONS_DESC
            ? b.submissionCount - a.submissionCount
            : sort === SummarySort.NAME_ASC
              ? (a.nickname ?? '').localeCompare(b.nickname ?? '', 'zh-CN')
              : b.completedDays - a.completedDays;
      return value || a.userId.localeCompare(b.userId);
    });
    return page(items, query);
  }
  async exportMemberBatch(actorId: string, id: string, query: SummaryRangeDto, cursor?: string) {
    const activity = await this.db.activity.findFirst({
      where: { id, ownerId: actorId, type: 'CHECKIN', status: { not: 'DRAFT' } },
      select: {
        ...activitySelect,
        members: {
          where: {
            status: { not: 'PENDING' as const },
            ...(query.memberId
              ? { userId: query.memberId }
              : cursor
                ? { userId: { gt: cursor } }
                : {}),
          },
          include: { user: { select: { nickname: true } } },
          orderBy: { userId: 'asc' as const },
          take: 50,
        },
      },
    });
    if (!activity?.rule) throw hidden();
    await this.sensitive(actorId, activity, !!query.includeMaskedPhone);
    const members = activity.members;
    if (!members.length) return { items: [] as MemberRow[], nextCursor: null as string | null };
    const data = await this.data(
      activity,
      query.from,
      query.to,
      !!query.includeMaskedPhone,
      query.memberId,
    );
    const items = query.incompleteOnly
      ? data.members.filter((member) => member.requiredDays > member.completedDays)
      : data.members;
    return { items, nextCursor: members.length === 50 ? members[49].userId : null };
  }
  async byDate(actorId: string, id: string, query: SummaryRangeDto) {
    assertSort(query.sort, [SummarySort.DATE_ASC, SummarySort.DATE_DESC]);
    const activity = await this.activity(actorId, id);
    const data = await this.data(activity, query.from, query.to, false, query.memberId);
    const items = query.incompleteOnly
      ? data.dates.filter((d) => d.incompleteMembers > 0)
      : data.dates;
    items.sort((a, b) =>
      query.sort === SummarySort.DATE_ASC
        ? a.date.localeCompare(b.date)
        : b.date.localeCompare(a.date),
    );
    return page(items, query);
  }
  async byActivity(actorId: string, id: string, query: SummaryRangeDto) {
    assertSort(query.sort, [
      SummarySort.COMPLETED_DESC,
      SummarySort.COMPLETED_ASC,
      SummarySort.SUBMISSIONS_DESC,
    ]);
    await this.group(actorId, id);
    dates(query.from, query.to);
    const activities = await this.db.activity.findMany({
      where: { groupId: id, type: 'CHECKIN', status: { not: 'DRAFT' } },
      select: activitySelect,
      orderBy: { id: 'asc' },
    });
    const rows = [];
    for (const activity of activities) {
      const data = await this.data(activity, query.from, query.to, false, query.memberId);
      const requiredDays = data.members.reduce((s, m) => s + m.requiredDays, 0);
      const completedDays = data.members.reduce((s, m) => s + m.completedDays, 0);
      rows.push({
        activityId: activity.id,
        title: activity.title,
        participantCount: data.members.length,
        requiredDays,
        completedDays,
        completionRate: rate(completedDays, requiredDays),
        submissionCount: data.members.reduce((s, m) => s + m.submissionCount, 0),
        attachmentCount: data.members.reduce((s, m) => s + m.attachmentCount, 0),
      });
    }
    rows.sort((a, b) => {
      const value =
        query.sort === SummarySort.COMPLETED_ASC
          ? a.completedDays - b.completedDays
          : query.sort === SummarySort.SUBMISSIONS_DESC
            ? b.submissionCount - a.submissionCount
            : b.completedDays - a.completedDays;
      return value || a.activityId.localeCompare(b.activityId);
    });
    return page(rows, query);
  }
  async text(actorId: string, id: string, input: SummaryTextDto) {
    parseMakeupDay(input.date);
    const activity = await this.activity(actorId, id);
    const data = await this.data(activity, input.date, input.date);
    const row = data.dates[0];
    const incomplete = data.members
      .filter((m) => m.requiredDays > m.completedDays)
      .sort((a, b) => a.userId.localeCompare(b.userId));
    const names = incomplete
      .slice(0, input.maxNames)
      .map((m) => (m.nickname ?? '未设置昵称').replace(/[\r\n\t]/g, ' ').slice(0, 80));
    const omittedCount = Math.max(0, incomplete.length - names.length);
    return {
      text: `活动：${activity.title.replace(/[\r\n\t]/g, ' ')}\n日期：${input.date}\n应完成 ${row.requiredMembers} 人，已完成 ${row.completedMembers} 人，未完成 ${row.incompleteMembers} 人，完成率 ${(row.completionRate * 100).toFixed(2)}%\n未完成：${names.join('、')}${omittedCount ? `……等 ${incomplete.length} 人` : ''}`,
      omittedCount,
      incompleteCount: incomplete.length,
    };
  }
  async savePreset(actorId: string, input: SaveSummaryPresetDto) {
    if (
      (input.scopeType === SummaryScope.ACTIVITY &&
        input.dimension === SummaryDimension.ACTIVITY) ||
      (input.scopeType === SummaryScope.GROUP && input.dimension !== SummaryDimension.ACTIVITY)
    )
      throw invalid();
    if (new Set(input.fields).size !== input.fields.length) throw invalid();
    if (input.scopeType === SummaryScope.ACTIVITY) await this.activity(actorId, input.scopeId);
    else await this.group(actorId, input.scopeId);
    if (input.fields.includes(SummaryField.PHONE_MASKED)) {
      if (input.scopeType !== SummaryScope.ACTIVITY) throw forbidden();
      await this.sensitive(actorId, await this.activity(actorId, input.scopeId), true);
    }
    // class-transformer 可能留下 undefined 可选字段；入库与幂等比较前先规范化成纯 JSON。
    const filters = JSON.parse(JSON.stringify({ ...(input.filters ?? {}) })) as Record<
      string,
      unknown
    >;
    if (filters.from || filters.to) {
      if (!filters.from || !filters.to) throw invalid();
      if (typeof filters.from !== 'string' || typeof filters.to !== 'string') throw invalid();
      dates(filters.from, filters.to);
    }
    const existing = await this.db.summaryPreset.findUnique({
      where: {
        ownerId_scopeType_scopeId_name: {
          ownerId: actorId,
          scopeType: input.scopeType,
          scopeId: input.scopeId,
          name: input.name,
        },
      },
    });
    const fields = JSON.parse(JSON.stringify(input.fields)) as string[];
    const sortValue = input.sort ? ({ sort: String(input.sort) } as const) : null;
    const sorts = sortValue ?? Prisma.JsonNull;
    const same = (row: typeof existing) =>
      row &&
      isDeepStrictEqual(row.fields, fields) &&
      isDeepStrictEqual(row.filters, filters) &&
      isDeepStrictEqual(row.sorts, sortValue) &&
      row.dimension === String(input.dimension);
    if (existing) {
      if (!same(existing)) throw conflict();
      return this.presentPreset(existing);
    }
    try {
      const row = await this.db.summaryPreset.create({
        data: {
          ownerId: actorId,
          scopeType: input.scopeType,
          scopeId: input.scopeId,
          name: input.name,
          dimension: input.dimension,
          fields,
          filters: filters as Prisma.InputJsonValue,
          sorts,
        },
      });
      return this.presentPreset(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const row = await this.db.summaryPreset.findUnique({
          where: {
            ownerId_scopeType_scopeId_name: {
              ownerId: actorId,
              scopeType: input.scopeType,
              scopeId: input.scopeId,
              name: input.name,
            },
          },
        });
        if (row && same(row)) return this.presentPreset(row);
        throw conflict();
      }
      throw error;
    }
  }
  async presets(
    actorId: string,
    scopeType?: SummaryScope,
    scopeId?: string,
    pageNumber = 1,
    pageSize = 20,
  ) {
    const rows = await this.db.summaryPreset.findMany({
      where: {
        ownerId: actorId,
        ...(scopeType ? { scopeType } : {}),
        ...(scopeId ? { scopeId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const visible = [];
    for (const row of rows) {
      try {
        if (row.scopeType === String(SummaryScope.ACTIVITY)) {
          const activity = await this.activity(actorId, row.scopeId);
          if (Array.isArray(row.fields) && row.fields.includes(String(SummaryField.PHONE_MASKED)))
            await this.sensitive(actorId, activity, true);
        } else await this.group(actorId, row.scopeId);
        visible.push(this.presentPreset(row));
      } catch (error) {
        if (!(error instanceof AppException) || ![403, 404].includes(error.getStatus()))
          throw error;
      }
    }
    return {
      total: visible.length,
      page: pageNumber,
      pageSize,
      items: visible.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
    };
  }
  private presentPreset(row: {
    id: string;
    name: string;
    scopeType: string;
    scopeId: string;
    dimension: string;
    fields: Prisma.JsonValue;
    filters: Prisma.JsonValue;
    sorts: Prisma.JsonValue | null;
  }) {
    return {
      id: row.id,
      name: row.name,
      scopeType: row.scopeType,
      scopeId: row.scopeId,
      dimension: row.dimension,
      fields: row.fields,
      filters: row.filters,
      sort:
        row.sorts && typeof row.sorts === 'object' && !Array.isArray(row.sorts)
          ? ((row.sorts as { sort?: string }).sort ?? null)
          : null,
    };
  }
}
