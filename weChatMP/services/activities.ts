import { request } from './http';

export type ActivityType = 'CHECKIN' | 'SIGNIN';
export type ActivityStatus = 'DRAFT' | 'PUBLISHED' | 'ENDED' | 'ARCHIVED';
export type FrequencyType = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
export interface ContentPart { enabled: boolean; required?: boolean; maxLength?: number; maxCount?: number }
export interface AudioContentPart extends ContentPart {
  minDurationMs?: number;
  maxDurationMs?: number;
}
export interface ContentRule {
  text: ContentPart;
  image: ContentPart;
  file: ContentPart;
  video?: ContentPart;
  location?: ContentPart;
  audio?: AudioContentPart;
  minimumContentTypes: number;
}
export interface ActivityRules {
  frequencyType: FrequencyType;
  weekdays?: number[];
  monthDays?: number[];
  customDates?: string[];
  dailyStartTime?: string;
  dailyEndTime?: string;
  dailySubmissionLimit: number;
  contentRule: ContentRule;
  allowViewOthers: boolean;
}

export const DEFAULT_READING_AUDIO: AudioContentPart = {
  enabled: true,
  required: true,
  maxCount: 1,
  minDurationMs: 3000,
  maxDurationMs: 600_000,
};

export function countEnabledContentTypes(rule: ContentRule): number {
  return [rule.text, rule.image, rule.file, rule.video, rule.location, rule.audio].filter(
    (part) => part?.enabled,
  ).length;
}
export interface ActivityCapabilities {
  canManage: boolean;
  canSubmit: boolean;
  canInvite: boolean;
  canViewProgress: boolean;
  /** 补卡规则/待审/审批：群组=圈主；个人=创建者 */
  canManageMakeup?: boolean;
}
export interface Activity {
  id: string;
  type: ActivityType;
  title: string;
  description?: string | null;
  groupId?: string | null;
  ownerId?: string;
  timezone?: string;
  startAt?: string;
  endAt?: string | null;
  status: ActivityStatus;
  rules?: ActivityRules;
  capabilities: ActivityCapabilities;
  /** M12-BE-02 */
  coverFileId?: string | null;
  overviewMediaFileIds?: string[];
  checkinUserCount?: number;
  /** M12-BE-03：计划归属；独立任务为 null */
  planId?: string | null;
  requiredInPlan?: boolean | null;
  /** M12-BE-04：目标打卡天数；null=未设定 */
  targetCheckinDays?: number | null;
  /** 本人有效业务日进度；仅目标已设时由详情返回 */
  targetCheckinCompletedDays?: number;
  /** M16：群组任务「全员可参与」；个人活动服务端恒 false */
  openToMembers?: boolean;
  /** M6-BE-04：允许成员点赞/评论；默认 true；关闭后历史只读，圈主点评仍可 */
  interactionEnabled?: boolean;
  ruleVersion?: number;
  ruleEffectiveAt?: string;
}
export interface ActivityPage { items: Activity[]; page: number; pageSize: number; total: number }
export interface CreateActivityInput {
  type: ActivityType;
  title: string;
  description?: string;
  groupId?: string;
  timezone?: string;
  startAt: string;
  endAt?: string;
  rules: ActivityRules;
  coverFileId?: string | null;
  overviewMediaFileIds?: string[];
  /** 仅创建时可设；后续改归属走计划 API */
  planId?: string;
  requiredInPlan?: boolean;
  /** 1–366；null 表示清除/不设 */
  targetCheckinDays?: number | null;
  /** M16：仅群组任务有意义；缺省服务端按 true */
  openToMembers?: boolean;
  /** M6：打卡任务默认 true */
  interactionEnabled?: boolean;
}

/** 已发布活动允许 PATCH 的资料与目标字段（不含冻结规则；openToMembers / interactionEnabled 可立即改） */
export type PublishedActivityUpdateInput = {
  title: string;
  description?: string;
  coverFileId?: string | null;
  overviewMediaFileIds?: string[];
  targetCheckinDays?: number | null;
  openToMembers?: boolean;
  interactionEnabled?: boolean;
};

/** M6-PM-02 R9 互动开关文案 */
export const interactionCopy = {
  switchLabel: '允许成员互动',
  switchHelp: '关闭后成员不能新点赞或评论；已有内容仍可查看；圈主点评不受影响',
  closed: '圈主已关闭互动',
} as const;

export const OVERVIEW_MEDIA_MAX = { image: 9, video: 1, audio: 1, total: 11 } as const;

export function validateOverviewMediaFileIds(ids: string[] | undefined | null): string {
  if (!ids) return '';
  if (ids.length > OVERVIEW_MEDIA_MAX.total) return `概述媒体最多 ${OVERVIEW_MEDIA_MAX.total} 个`;
  if (ids.some((id) => !id.trim())) return '概述媒体文件无效';
  return '';
}

export function defaultRules(type: ActivityType): ActivityRules {
  const checkin = type === 'CHECKIN';
  return { frequencyType: 'DAILY', dailySubmissionLimit: 1, allowViewOthers: false, contentRule: {
    text: { enabled: checkin, required: false, maxLength: 5000 }, image: { enabled: false, required: false, maxCount: 9 }, file: { enabled: false, required: false, maxCount: 5 }, minimumContentTypes: checkin ? 1 : 0,
  } };
}

export function validateTargetCheckinDays(value: number | null | undefined): string {
  if (value == null) return '';
  if (!Number.isInteger(value) || value < 1 || value > 366) return '目标打卡天数须为 1–366，或不设置';
  return '';
}

function activityLocalDate(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T/.exec(iso);
  if (match) return match[1];
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseLocalYmd(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** 活动周规则：1=周一 … 7=周日 */
function appWeekday(date: Date): number {
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

/** 有结束时间时，按频率统计可打卡业务日数；无结束时间返回 null（不限制） */
export function countScheduledCheckinDays(
  startAt: string,
  endAt: string | undefined | null,
  rules: ActivityRules,
): number | null {
  if (!endAt) return null;
  const startDate = activityLocalDate(startAt);
  const endDate = activityLocalDate(endAt);
  if (!startDate || !endDate || startDate > endDate) return null;

  if (rules.frequencyType === 'CUSTOM') {
    return (rules.customDates || []).filter((date) => date >= startDate && date <= endDate).length;
  }

  const start = parseLocalYmd(startDate);
  const end = parseLocalYmd(endDate);
  if (!start || !end) return null;

  const weekdays = new Set(rules.weekdays || []);
  const monthDays = new Set(rules.monthDays || []);
  let count = 0;
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    if (rules.frequencyType === 'DAILY') {
      count += 1;
    } else if (rules.frequencyType === 'WEEKLY' && weekdays.has(appWeekday(cursor))) {
      count += 1;
    } else if (rules.frequencyType === 'MONTHLY' && monthDays.has(cursor.getDate())) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

/** 目标打卡天数是否超出结束时间可覆盖的日程 */
export function validateTargetFitsSchedule(input: {
  targetCheckinDays?: number | null;
  startAt: string;
  endAt?: string | null;
  rules: ActivityRules;
}): string {
  if (input.targetCheckinDays == null) return '';
  const available = countScheduledCheckinDays(input.startAt, input.endAt, input.rules);
  if (available == null) return '';
  if (available < input.targetCheckinDays) return '打卡时间超出结束时间';
  return '';
}

/** PM-02 R3：成员可见时的目标进度文案；未设目标返回空串 */
export function formatTargetProgressLabel(
  targetDays?: number | null,
  completedDays?: number | null,
): string {
  if (targetDays == null || !Number.isInteger(targetDays) || targetDays < 1) return '';
  const done = Math.max(0, Number(completedDays) || 0);
  if (done >= targetDays) return `目标已达成 · ${targetDays} 天`;
  return `目标 ${targetDays} 天 · 已完成 ${done} 天`;
}

export function formatRuleVersionHint(version?: number | null, effectiveAt?: string | null): string {
  if (version == null || !Number.isFinite(version)) return '';
  const when = formatRuleEffectiveAt(effectiveAt);
  return when ? `规则版本 v${version} · 生效 ${when}` : `规则版本 v${version}`;
}

/** M16-PM-01 R6：全员可参与 / 仅邀请文案 */
export const openToMembersCopy = {
  detailOpen: '本圈成员均可参与',
  detailClosed: '仅受邀成员可参与',
  gateEmpty: '当前仅受邀成员可打卡',
  manageInviteCta: '去邀请伙伴',
  inviteLinkDescClosed: '成员需通过活动邀请加入后才能打卡',
  inviteLinkDescOpen: '创建邀请并分享给伙伴',
  inviteCreateHint: '已关闭全员参与，成员需通过活动邀请加入后才能打卡',
} as const;

/** 群组任务且显式关闭全员参与 */
export function isInviteOnlyParticipation(
  activity: Pick<Activity, 'groupId' | 'openToMembers'> | null | undefined,
): boolean {
  return Boolean(activity?.groupId) && activity?.openToMembers === false;
}

/** 资料区「参与模式」；个人活动返回空串 */
export function participationModeLabel(
  activity: Pick<Activity, 'groupId' | 'openToMembers'> | null | undefined,
): string {
  if (!activity?.groupId) return '';
  return isInviteOnlyParticipation(activity)
    ? openToMembersCopy.detailClosed
    : openToMembersCopy.detailOpen;
}

/** 列表/计划摘要短标签：仅关模式显示，避免开模式堆砌 */
export function participationListHint(
  activity: Pick<Activity, 'groupId' | 'openToMembers'> | null | undefined,
): string {
  return isInviteOnlyParticipation(activity) ? '仅受邀' : '';
}

export function formatRuleEffectiveAt(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (map.year && map.month && map.day && map.hour && map.minute) {
      return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`;
    }
  } catch {
    // fall through
  }
  return value;
}

export function validateActivity(input: CreateActivityInput): string {
  if (Array.from(input.title.trim()).length < 2 || Array.from(input.title.trim()).length > 100) return '活动名称需为 2–100 个字';
  if (Array.from(input.description || '').length > 2000) return '活动描述不能超过 2000 字';
  const targetError = validateTargetCheckinDays(input.targetCheckinDays);
  if (targetError) return targetError;
  if (input.type === 'SIGNIN' && input.targetCheckinDays != null) return '签到活动不能设置目标打卡天数';
  const overviewError = validateOverviewMediaFileIds(input.overviewMediaFileIds);
  if (overviewError) return overviewError;
  if (input.timezone != null && input.timezone !== '' && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(input.timezone)) {
    return '请输入有效 IANA 时区';
  }
  if (!Number.isFinite(Date.parse(input.startAt)) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(input.startAt)) return '开始时间无效';
  if (input.endAt && (!Number.isFinite(Date.parse(input.endAt)) || Date.parse(input.endAt) <= Date.parse(input.startAt))) return '结束时间必须晚于开始时间';
  const rules = input.rules;
  if (rules.frequencyType === 'WEEKLY' && (!rules.weekdays?.length || new Set(rules.weekdays).size !== rules.weekdays.length)) return '请选择互不重复的每周日期';
  if (rules.frequencyType === 'WEEKLY' && rules.weekdays?.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) return '星期只能为 1–7';
  if (rules.frequencyType === 'MONTHLY' && (!rules.monthDays?.length || new Set(rules.monthDays).size !== rules.monthDays.length)) return '请选择互不重复的每月日期';
  if (rules.frequencyType === 'MONTHLY' && rules.monthDays?.some((day) => !Number.isInteger(day) || day < 1 || day > 31)) return '每月日期只能为 1–31';
  if (rules.frequencyType === 'CUSTOM' && (!rules.customDates?.length || new Set(rules.customDates).size !== rules.customDates.length)) {
    return '自定义频率需要日期';
  }
  if (rules.frequencyType === 'CUSTOM' && rules.customDates?.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) return '自定义日期格式无效';
  if (rules.frequencyType === 'DAILY' && (rules.weekdays?.length || rules.monthDays?.length || rules.customDates?.length)) return '每日周期不能设置指定日期';
  if ((rules.dailyStartTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(rules.dailyStartTime)) || (rules.dailyEndTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(rules.dailyEndTime))) return '每日时段格式应为 HH:mm';
  if ((rules.dailyStartTime && !rules.dailyEndTime) || (!rules.dailyStartTime && rules.dailyEndTime) || (rules.dailyStartTime && rules.dailyEndTime && rules.dailyStartTime >= rules.dailyEndTime)) return '每日时段必须成对且结束晚于开始';
  const targetScheduleError = validateTargetFitsSchedule({
    targetCheckinDays: input.targetCheckinDays,
    startAt: input.startAt,
    endAt: input.endAt,
    rules,
  });
  if (targetScheduleError) return targetScheduleError;
  const enabled = countEnabledContentTypes(rules.contentRule);
  if (input.type === 'SIGNIN') {
    const audioOn = Boolean(rules.contentRule.audio?.enabled);
    if (audioOn) return '签到不能要求内容或多次提交';
    return enabled === 0 && rules.contentRule.minimumContentTypes === 0 && rules.dailySubmissionLimit === 1
      ? ''
      : '签到不能要求内容或多次提交';
  }
  if (rules.dailySubmissionLimit < 1 || rules.dailySubmissionLimit > 10) return '每日上限需为 1–10 次';
  if (rules.contentRule.audio?.required && !rules.contentRule.audio.enabled) return '录音必填时须启用录音';
  if (enabled < 1 || rules.contentRule.minimumContentTypes < 1 || rules.contentRule.minimumContentTypes > enabled) {
    return '请至少启用一种打卡内容';
  }
  return '';
}

export function allowedTransitions(activity: Activity): ('publish' | 'end' | 'archive')[] {
  if (!activity.capabilities.canManage) return [];
  if (activity.status === 'DRAFT') return ['publish'];
  if (activity.status === 'PUBLISHED') return ['end'];
  if (activity.status === 'ENDED') return ['archive'];
  return [];
}

/** M12-FE-01：圈内任务列表查询；`groupId` 由服务端做成员鉴权。 */
export function activityListQuery(
  page: number,
  pageSize = 20,
  status?: ActivityStatus,
  title?: string,
  groupId?: string,
): string {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (status) parts.push(`status=${status}`);
  if (title?.trim()) parts.push(`title=${encodeURIComponent(title.trim())}`);
  if (groupId) parts.push(`groupId=${encodeURIComponent(groupId)}`);
  return parts.join('&');
}

export const activityService = {
  list: (page: number, status?: ActivityStatus, pageSize = 20, title?: string, groupId?: string) =>
    request<ActivityPage>({ path: `/activities?${activityListQuery(page, pageSize, status, title, groupId)}`, showErrorToast: false }),
  get: (id: string) => request<Activity>({ path: `/activities/${encodeURIComponent(id)}`, showErrorToast: false }),
  create: (input: CreateActivityInput, key: string) => request<Activity, CreateActivityInput>({ path: '/activities', method: 'POST', data: input, header: { 'Idempotency-Key': key }, showErrorToast: false }),
  update: (
    id: string,
    input: Omit<CreateActivityInput, 'type' | 'groupId' | 'planId' | 'requiredInPlan'> | PublishedActivityUpdateInput,
  ) =>
    request<Activity, typeof input>({
      path: `/activities/${encodeURIComponent(id)}/update`,
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),
  transition: (id: string, action: 'publish' | 'end' | 'archive') =>
    request<Activity>({ path: `/activities/${encodeURIComponent(id)}/${action}`, method: 'POST', showErrorToast: false }),
};
