import { HttpStatus, Injectable } from '@nestjs/common';
import { GroupMemberStatus, GroupStatus } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { businessDateAt } from '../statistics/completion-business-day';
import {
  CompletionLeaderboardMetric as Metric,
  CompletionLeaderboardPeriod as Period,
  CompletionLeaderboardQueryDto,
  CompletionLeaderboardScope as Scope,
} from './completion-leaderboard.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '排行榜参数无效', HttpStatus.BAD_REQUEST);
const incomplete = () =>
  new AppException(ErrorCode.CONFLICT, '连续榜事实尚未校准', HttpStatus.CONFLICT);

function range(query: CompletionLeaderboardQueryDto) {
  const { periodType, period } = query;
  if (periodType === Period.ALL) {
    if (period) throw invalid();
    return { from: '0001-01-01', to: new Date().toISOString().slice(0, 10) };
  }
  if (!period) throw invalid();
  if (periodType === Period.DAY) {
    const parsed = new Date(`${period}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(period) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== period
    )
      throw invalid();
    return { from: period, to: period };
  }
  if (periodType === Period.MONTH) {
    const m = /^(\d{4})-(\d{2})$/.exec(period);
    if (!m || +m[2] < 1 || +m[2] > 12) throw invalid();
    const last = new Date(Date.UTC(+m[1], +m[2], 0)).toISOString().slice(0, 10);
    return { from: `${period}-01`, to: last };
  }
  const m = /^(\d{4})-W(\d{2})$/.exec(period);
  if (!m || +m[2] < 1 || +m[2] > 53) throw invalid();
  const jan4 = new Date(Date.UTC(+m[1], 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (jan4.getUTCDay() || 7) + 1 + (+m[2] - 1) * 7);
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  if (thursday.getUTCFullYear() !== +m[1]) throw invalid();
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}

type Fact = {
  user_id: string;
  business_date: Date;
  required: boolean;
  completed: boolean;
  leaderboard_eligible: boolean;
  streak_eligible: boolean;
  leaderboard_submission_count: number;
  last_eligible_submission_at: Date | null;
  daily_completed_at: Date | null;
  rule_version: number | null;
};

@Injectable()
export class CompletionLeaderboardService {
  constructor(
    private readonly db: PrismaService,
    private readonly avatars: AvatarUrlPresenter,
  ) {}

  async list(userId: string | null, groupId: string, query: CompletionLeaderboardQueryDto) {
    const group = await this.db.group.findUnique({ where: { id: groupId } });
    const requester = userId ? await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    }) : null;
    if (
      !group ||
      group.status !== GroupStatus.ACTIVE ||
      (userId ? requester?.status !== GroupMemberStatus.ACTIVE : group.visibility !== 'DISCOVERABLE' || query.scopeType !== Scope.GROUP)
    )
      throw hidden();
    if (
      !Number.isInteger(query.page) ||
      query.page < 1 ||
      !Number.isInteger(query.pageSize) ||
      query.pageSize < 1 ||
      query.pageSize > 100
    )
      throw invalid();
    const scopeId = query.scopeType === Scope.GROUP ? groupId : query.scopeId;
    if (!scopeId || (query.scopeType === Scope.GROUP && query.scopeId && query.scopeId !== groupId))
      throw invalid();
    const activity =
      query.scopeType === Scope.TASK
        ? await this.db.activity.findFirst({
            where: { id: scopeId, groupId },
            select: { id: true, timezone: true, startAt: true, publishedAt: true },
          })
        : null;
    const plan =
      query.scopeType === Scope.PLAN
        ? await this.db.plan.findFirst({
            where: { id: scopeId, groupId },
            select: { id: true, timezone: true, startDate: true, publishedAt: true },
          })
        : null;
    if (query.scopeType === Scope.TASK && !activity) throw hidden();
    if (query.scopeType === Scope.PLAN && !plan) throw hidden();
    const ruleRows =
      query.scopeType === Scope.GROUP
        ? await this.db.$queryRaw<
            { enabled: boolean; timezone: string; effective_business_date: Date }[]
          >`SELECT enabled,timezone,effective_business_date FROM group_completion_rule_versions WHERE group_id=${groupId}::uuid ORDER BY effective_business_date,version`
        : [];
    const { from, to } = range(query);
    const enabledVersions = ruleRows.filter((row) => row.enabled);
    const applicableRule = [...ruleRows]
      .reverse()
      .find((row) => row.effective_business_date.toISOString().slice(0, 10) <= to);
    const timezone =
      activity?.timezone ??
      plan?.timezone ??
      applicableRule?.timezone ??
      ruleRows.at(-1)?.timezone ??
      'Asia/Shanghai';
    const scopeStart =
      enabledVersions[0] && query.scopeType === Scope.GROUP
        ? enabledVersions[0].effective_business_date.toISOString().slice(0, 10)
        : businessDateAt(
            activity?.publishedAt ??
              activity?.startAt ??
              plan?.publishedAt ??
              plan?.startDate ??
              group.createdAt,
            timezone,
          );
    const today = businessDateAt(new Date(), timezone);
    const effectiveTo = to < today ? to : today;
    if (query.scopeType === Scope.GROUP && query.metric !== Metric.VALID_SUBMISSION_COUNT) {
      const overlap = ruleRows.some(
        (row, index) =>
          row.enabled &&
          row.effective_business_date.toISOString().slice(0, 10) <= effectiveTo &&
          (!ruleRows[index + 1] ||
            ruleRows[index + 1].effective_business_date.toISOString().slice(0, 10) > from),
      );
      if (!overlap) throw invalid();
    }
    if (query.metric === Metric.CURRENT_STREAK && from > today) throw invalid();
    const members = await this.db.groupMember.findMany({
      where: { groupId, status: GroupMemberStatus.ACTIVE },
      include: { user: { select: { nickname: true, avatarUrl: true } } },
      orderBy: { userId: 'asc' },
    });
    const facts = await this.db.$queryRaw<
      Fact[]
    >`SELECT user_id, business_date, required, completed, leaderboard_eligible, streak_eligible, leaderboard_submission_count,last_eligible_submission_at,daily_completed_at,rule_version FROM completion_leaderboard_daily WHERE scope_type = ${query.scopeType} AND scope_id = ${scopeId}::uuid AND metric_version = 2 AND business_date BETWEEN ${from}::date AND ${effectiveTo}::date AND (${query.ruleVersion ?? null}::int IS NULL OR rule_version=${query.ruleVersion ?? null}::int) ORDER BY user_id, business_date`;
    const byUser = new Map<string, Fact[]>();
    for (const fact of facts) byUser.set(fact.user_id, [...(byUser.get(fact.user_id) ?? []), fact]);
    if (query.metric === Metric.CURRENT_STREAK) {
      for (const member of members) {
        const joined = businessDateAt(member.joinedAt, timezone);
        const start = [from, scopeStart, joined].sort().at(-1)!;
        const expected =
          start > effectiveTo
            ? 0
            : Math.round(
                (Date.parse(`${effectiveTo}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
                  86_400_000,
              ) + 1;
        const actual = (byUser.get(member.userId) ?? []).filter(
          (row) => row.business_date.toISOString().slice(0, 10) >= start,
        ).length;
        if (actual !== expected) throw incomplete();
      }
    }
    const scored = members.map((member) => {
      const rows = byUser.get(member.userId) ?? [];
      let value = 0;
      if (query.metric === Metric.VALID_SUBMISSION_COUNT)
        value = rows.reduce((sum, row) => sum + row.leaderboard_submission_count, 0);
      else if (query.metric === Metric.COMPLETED_DAYS)
        value = rows.filter((row) => row.completed && row.leaderboard_eligible).length;
      else {
        const joined = businessDateAt(member.joinedAt, timezone);
        const start = [from, scopeStart, joined].sort().at(-1)!;
        for (const row of rows.filter(
          (fact) => fact.required && fact.business_date.toISOString().slice(0, 10) >= start,
        ))
          value = row.completed && row.leaderboard_eligible && row.streak_eligible ? value + 1 : 0;
      }
      const contributed =
        query.metric === Metric.VALID_SUBMISSION_COUNT
          ? rows.filter((row) => row.leaderboard_submission_count > 0)
          : rows.filter((row) => row.completed && row.leaderboard_eligible);
      const last = contributed.at(-1);
      const achievedAt = last
        ? ((query.metric === Metric.VALID_SUBMISSION_COUNT
            ? last.last_eligible_submission_at
            : last.daily_completed_at
          )?.toISOString() ?? last.business_date.toISOString())
        : null;
      return {
        userId: member.userId,
        nickname: member.user.nickname,
        avatarUrl: member.user.avatarUrl,
        value,
        achievedAt,
      };
    });
    scored.sort(
      (a, b) =>
        b.value - a.value ||
        (a.achievedAt ?? '9999').localeCompare(b.achievedAt ?? '9999') ||
        a.userId.localeCompare(b.userId),
    );
    const counts = new Map<number, number>();
    for (const row of scored) counts.set(row.value, (counts.get(row.value) ?? 0) + 1);
    let rank = 1;
    const ranked = scored.map((row, index) => {
      if (index && row.value < scored[index - 1].value) rank = index + 1;
      return { ...row, rank, tied: (counts.get(row.value) ?? 0) > 1 };
    });
    const pageItems = ranked.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    const avatarUrls = await this.avatars.presentMany(pageItems.map((row) => row.avatarUrl));
    return {
      metricVersion: 2,
      scopeType: query.scopeType,
      scopeId,
      metric: query.metric,
      periodType: query.periodType,
      period: query.period ?? null,
      requestedRuleVersion: query.ruleVersion ?? null,
      ruleVersions: [
        ...new Set(
          facts
            .map((fact) => fact.rule_version)
            .filter((value): value is number => typeof value === 'number'),
        ),
      ].sort((a, b) => a - b),
      items: pageItems.map((row, index) => userId ? ({
        ...row,
        avatarUrl: avatarUrls[index] ?? null,
      }) : ({ rank: row.rank, value: row.value, tied: row.tied, userId: '', nickname: row.nickname, avatarUrl: avatarUrls[index] ?? null, achievedAt: null })),
      total: ranked.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
