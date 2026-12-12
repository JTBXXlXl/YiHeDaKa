import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { businessDateAt } from './completion-business-day';
import {
  GroupCompletionStatsPeriod as Period,
  GroupCompletionStatsQueryDto,
  GroupCompletionStatsScope as Scope,
} from './group-completion-statistics.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '统计资源不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '统计范围无效', HttpStatus.BAD_REQUEST);
const incomplete = () =>
  new AppException(ErrorCode.CONFLICT, '统计事实尚未校准', HttpStatus.CONFLICT);
const DAY = 86_400_000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

function days(from: string, to: string) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    dateKey(start) !== from ||
    dateKey(end) !== to
  )
    throw invalid();
  const count = Math.round((end.getTime() - start.getTime()) / DAY) + 1;
  if (count < 1 || count > 366) throw invalid();
  return Array.from({ length: count }, (_, index) =>
    dateKey(new Date(start.getTime() + index * DAY)),
  );
}

type Bucket = {
  from: string;
  to: string;
  memberCount: number;
  requiredMemberDays: number | null;
  completedMemberDays: number | null;
  completionRate: number | null;
  validSubmissionCount: number;
  eligibleSubmissionCount: number;
};
type ProjectionRow = {
  user_id: string;
  business_date: Date;
  required: boolean;
  completed: boolean;
  leaderboard_submission_count: number;
};
type SourceStateRow = {
  user_id: string;
  business_date: Date;
  required: boolean;
  completed: boolean;
};
type FactCountRow = { user_id: string; business_date: Date; count: number; eligible_count: number };
type RuleRow = { enabled: boolean; timezone: string; effective_business_date: Date };

@Injectable()
export class GroupCompletionStatisticsService {
  constructor(private readonly db: PrismaService) {}

  async query(actorId: string, groupId: string, input: GroupCompletionStatsQueryDto) {
    const selectedDays = days(input.from, input.to);
    if (
      !Object.values(Period).includes(input.periodType) ||
      !Object.values(Scope).includes(input.scopeType)
    )
      throw invalid();
    if (
      !Number.isInteger(input.page) ||
      input.page < 1 ||
      !Number.isInteger(input.pageSize) ||
      input.pageSize < 1 ||
      input.pageSize > 100
    )
      throw invalid();
    const group = await this.db.group.findUnique({
      where: { id: groupId },
      select: { status: true },
    });
    const actor = await this.db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: actorId } },
      select: { status: true, role: true },
    });
    if (!group || group.status !== 'ACTIVE' || actor?.status !== 'ACTIVE') throw hidden();
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN')
      throw new AppException(ErrorCode.FORBIDDEN, '无统计权限', HttpStatus.FORBIDDEN);
    const scopeId = input.scopeType === Scope.GROUP ? groupId : input.scopeId;
    if (!scopeId || (input.scopeType === Scope.GROUP && input.scopeId && input.scopeId !== groupId))
      throw invalid();
    const activity =
      input.scopeType === Scope.TASK
        ? await this.db.activity.findFirst({
            where: { id: scopeId, groupId, type: 'CHECKIN', status: { not: 'DRAFT' } },
            select: { id: true, timezone: true, publishedAt: true, startAt: true },
          })
        : null;
    const plan =
      input.scopeType === Scope.PLAN
        ? await this.db.plan.findFirst({
            where: { id: scopeId, groupId, status: { not: 'DRAFT' } },
            select: { id: true, timezone: true, publishedAt: true, startDate: true },
          })
        : null;
    if (input.scopeType === Scope.TASK && !activity) throw hidden();
    if (input.scopeType === Scope.PLAN && !plan) throw hidden();

    let members = await this.db.groupMember.findMany({
      where: { groupId, status: 'ACTIVE' },
      select: { id: true, userId: true, joinedAt: true },
    });
    if (input.memberId) {
      if (!members.some((member) => member.userId === input.memberId)) throw hidden();
      members = members.filter((member) => member.userId === input.memberId);
    }
    if (input.categoryId) {
      const categories = await this.db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM group_member_categories WHERE id=${input.categoryId}::uuid AND group_id=${groupId}::uuid AND deleted_at IS NULL`;
      if (!categories.length) throw hidden();
      const assigned = await this.db.$queryRaw<
        { member_id: string }[]
      >`SELECT member_id FROM group_member_category_assignments WHERE category_id=${input.categoryId}::uuid`;
      const ids = new Set(assigned.map((row) => row.member_id));
      members = members.filter((member) => ids.has(member.id));
    }
    const ruleRows =
      input.scopeType === Scope.GROUP
        ? await this.db.$queryRaw<
            RuleRow[]
          >`SELECT enabled,timezone,effective_business_date FROM group_completion_rule_versions WHERE group_id=${groupId}::uuid ORDER BY effective_business_date,version`
        : [];
    const ruleOn = (day: string) =>
      [...ruleRows].reverse().find((row) => dateKey(row.effective_business_date) <= day);
    const configuredOn = (day: string) =>
      input.scopeType !== Scope.GROUP || Boolean(ruleOn(day)?.enabled);
    const bucketKey = (day: string) => {
      if (input.periodType === Period.CUSTOM) return input.from;
      if (input.periodType === Period.DAY) return day;
      if (input.periodType === Period.MONTH) return `${day.slice(0, 7)}-01`;
      const date = new Date(`${day}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - (date.getUTCDay() || 7) + 1);
      return dateKey(date);
    };
    const buckets = new Map<string, Bucket>();
    const dayToBucket = new Map<string, Bucket>();
    for (const day of selectedDays) {
      const key = bucketKey(day);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          from: day,
          to: day,
          memberCount: members.length,
          requiredMemberDays: null,
          completedMemberDays: null,
          completionRate: null,
          validSubmissionCount: 0,
          eligibleSubmissionCount: 0,
        };
        buckets.set(key, bucket);
      }
      bucket.to = day;
      if (configuredOn(day)) {
        bucket.requiredMemberDays ??= 0;
        bucket.completedMemberDays ??= 0;
      }
      dayToBucket.set(day, bucket);
    }
    if (members.length) {
      const memberIds = members.map((member) => member.userId);
      const projections = await this.db.$queryRaw<ProjectionRow[]>`
        SELECT user_id,business_date,required,completed,leaderboard_submission_count
        FROM completion_leaderboard_daily WHERE scope_type=${input.scopeType} AND scope_id=${scopeId}::uuid
          AND metric_version=2 AND business_date BETWEEN ${input.from}::date AND ${input.to}::date
          AND user_id = ANY(${memberIds}::uuid[])`;
      const counts =
        input.scopeType === Scope.GROUP
          ? await this.db.$queryRaw<FactCountRow[]>`
          SELECT f.user_id,f.business_date,SUM(f.valid_submission_count)::int AS count,
            SUM(f.leaderboard_submission_count)::int AS eligible_count
          FROM completion_facts f JOIN activities a ON a.id=f.scope_id
          WHERE f.scope_type='TASK' AND f.metric_version=2 AND a.group_id=${groupId}::uuid
            AND f.business_date BETWEEN ${input.from}::date AND ${input.to}::date
            AND f.user_id = ANY(${memberIds}::uuid[]) GROUP BY f.user_id,f.business_date`
          : await this.db.$queryRaw<FactCountRow[]>`
          SELECT user_id,business_date,valid_submission_count AS count,
            leaderboard_submission_count AS eligible_count FROM completion_facts
          WHERE scope_type=${input.scopeType} AND scope_id=${scopeId}::uuid AND metric_version=2
            AND business_date BETWEEN ${input.from}::date AND ${input.to}::date
            AND user_id = ANY(${memberIds}::uuid[])`;
      const sourceStates = await this.db.$queryRaw<SourceStateRow[]>`
        SELECT user_id,business_date,required,completed FROM completion_facts
        WHERE scope_type=${input.scopeType} AND scope_id=${scopeId}::uuid AND metric_version=2
          AND business_date BETWEEN ${input.from}::date AND ${input.to}::date
          AND user_id = ANY(${memberIds}::uuid[])`;
      const sourceState = new Map(
        sourceStates.map((row) => [`${row.user_id}|${dateKey(row.business_date)}`, row]),
      );
      const projected = new Map<string, ProjectionRow>();
      const sourceEligible = new Map(
        counts.map((row) => [`${row.user_id}|${dateKey(row.business_date)}`, row.eligible_count]),
      );
      for (const row of projections) {
        const key = `${row.user_id}|${dateKey(row.business_date)}`;
        projected.set(key, row);
        if (row.leaderboard_submission_count !== (sourceEligible.get(key) ?? 0)) throw incomplete();
        const state = sourceState.get(key);
        if (state && (row.required !== state.required || row.completed !== state.completed))
          throw incomplete();
        const bucket = dayToBucket.get(dateKey(row.business_date));
        if (!bucket) continue;
        bucket.eligibleSubmissionCount += row.leaderboard_submission_count;
        if (bucket.requiredMemberDays !== null && row.required) bucket.requiredMemberDays++;
        if (bucket.completedMemberDays !== null && row.completed) bucket.completedMemberDays++;
      }
      for (const row of counts) {
        const bucket = dayToBucket.get(dateKey(row.business_date));
        if (bucket) bucket.validSubmissionCount += row.count;
        if (
          (projected.get(`${row.user_id}|${dateKey(row.business_date)}`)
            ?.leaderboard_submission_count ?? 0) !== row.eligible_count
        )
          throw incomplete();
      }
      const scopeTimezone = activity?.timezone ?? plan?.timezone ?? 'Asia/Shanghai';
      const scopeStart =
        activity || plan
          ? businessDateAt(
              activity?.publishedAt ?? activity?.startAt ?? plan?.publishedAt ?? plan!.startDate,
              scopeTimezone,
            )
          : input.from;
      for (const member of members)
        for (const day of selectedDays) {
          if (!configuredOn(day)) continue;
          const timezone =
            input.scopeType === Scope.GROUP
              ? (ruleOn(day)?.timezone ?? scopeTimezone)
              : scopeTimezone;
          if (
            day > businessDateAt(new Date(), timezone) ||
            day < scopeStart ||
            day < businessDateAt(member.joinedAt, timezone)
          )
            continue;
          if (
            !projected.has(`${member.userId}|${day}`) ||
            !sourceState.has(`${member.userId}|${day}`)
          )
            throw incomplete();
        }
    }
    const items = [...buckets.values()];
    for (const bucket of items)
      if (bucket.requiredMemberDays !== null)
        bucket.completionRate = bucket.requiredMemberDays
          ? Number(((bucket.completedMemberDays ?? 0) / bucket.requiredMemberDays).toFixed(4))
          : 0;
    const configured = items.some((bucket) => bucket.requiredMemberDays !== null);
    const totals: Bucket = {
      from: input.from,
      to: input.to,
      memberCount: members.length,
      requiredMemberDays: configured
        ? items.reduce((sum, row) => sum + (row.requiredMemberDays ?? 0), 0)
        : null,
      completedMemberDays: configured
        ? items.reduce((sum, row) => sum + (row.completedMemberDays ?? 0), 0)
        : null,
      completionRate: null,
      validSubmissionCount: items.reduce((sum, row) => sum + row.validSubmissionCount, 0),
      eligibleSubmissionCount: items.reduce((sum, row) => sum + row.eligibleSubmissionCount, 0),
    };
    if (totals.requiredMemberDays !== null)
      totals.completionRate = totals.requiredMemberDays
        ? Number(((totals.completedMemberDays ?? 0) / totals.requiredMemberDays).toFixed(4))
        : 0;
    return {
      scopeType: input.scopeType,
      scopeId,
      periodType: input.periodType,
      memberCount: members.length,
      completionConfigured: configured,
      totals,
      items: items.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
      total: items.length,
      page: input.page,
      pageSize: input.pageSize,
    };
  }
}
