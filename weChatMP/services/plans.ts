import { request } from './http';
import type { PageResult } from './groups';

export type PlanStatus = 'DRAFT' | 'PUBLISHED' | 'ENDED' | 'ARCHIVED';

export interface PlanTask {
  id: string;
  title: string;
  status: string;
  requiredInPlan: boolean;
  /** M16-BE-02：计划活动摘要参与模式 */
  openToMembers?: boolean;
}

export interface Plan {
  id: string;
  groupId: string;
  creatorId: string;
  name: string;
  goal?: string | null;
  timezone: string;
  startDate: string;
  endDate?: string | null;
  status: PlanStatus;
  ruleVersion: number;
  ruleEffectiveAt: string;
  taskCount: number;
  tasks?: PlanTask[];
}

export interface CreatePlanInput {
  name: string;
  goal?: string;
  timezone?: string;
  startDate: string;
  endDate?: string;
}

export interface UpdatePlanInput {
  name?: string;
  goal?: string;
  timezone?: string;
  startDate?: string;
  endDate?: string | null;
}

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  DRAFT: '草稿',
  PUBLISHED: '进行中',
  ENDED: '已结束',
  ARCHIVED: '已归档',
};

export function validatePlan(input: CreatePlanInput): string {
  const name = input.name.trim();
  if (Array.from(name).length < 2 || Array.from(name).length > 60) return '计划名称需为 2–60 个字';
  if (Array.from(input.goal || '').length > 500) return '目标说明不能超过 500 字';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || Number.isNaN(Date.parse(`${input.startDate}T00:00:00Z`))) {
    return '请填写有效的开始日期';
  }
  // 拒绝 2026-02-30 这类合法格式但非法日历日
  if (new Date(`${input.startDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.startDate) {
    return '请填写有效的开始日期';
  }
  if (input.endDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.endDate) || Number.isNaN(Date.parse(`${input.endDate}T00:00:00Z`))) {
      return '结束日期格式无效';
    }
    if (new Date(`${input.endDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.endDate) {
      return '结束日期格式无效';
    }
    if (input.endDate < input.startDate) return '结束日期不能早于开始日期';
  }
  if (input.timezone != null && input.timezone !== '' && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(input.timezone)) {
    return '请输入有效 IANA 时区';
  }
  return '';
}

export function planStatusLabel(status: string): string {
  return PLAN_STATUS_LABEL[status as PlanStatus] || status;
}

export function allowedPlanTransitions(status: PlanStatus): Array<'publish' | 'end' | 'archive'> {
  if (status === 'DRAFT') return ['publish'];
  if (status === 'PUBLISHED') return ['end'];
  if (status === 'ENDED') return ['archive'];
  return [];
}

export function mapPlanError(error: { code?: string | number; message?: string } | null | undefined): string {
  const code = String(error?.code || '');
  const message = error?.message || '';
  if (code === 'RESOURCE_NOT_FOUND') return '计划不存在或无权查看';
  if (code === 'FORBIDDEN') return '没有权限执行此操作';
  if (code === 'CONFLICT') return message || '当前状态不可执行该操作';
  if (code === 'VALIDATION_FAILED') {
    if (/overlap|交集|window/i.test(message)) return '活动时间与计划时间没有重叠';
    if (/SIGNIN|签到/i.test(message)) return '仅打卡活动可加入计划';
    if (/跨圈|same group|group/i.test(message)) return '只能关联本圈活动';
    return message || '参数无效，请修正后重试';
  }
  return message || '操作失败，请稍后重试';
}

function planPath(id: string, suffix = ''): string {
  return `/plans/${encodeURIComponent(id)}${suffix}`;
}

export const planService = {
  list: (groupId: string, page: number, pageSize = 5) =>
    request<PageResult<Plan>>({
      path: `/groups/${encodeURIComponent(groupId)}/plans?page=${page}&pageSize=${pageSize}`,
      showErrorToast: false,
    }),
  get: (id: string) => request<Plan>({ path: planPath(id), showErrorToast: false }),
  listTasks: (id: string, page: number, pageSize = 5) =>
    request<PageResult<PlanTask>>({
      path: `${planPath(id)}/tasks?page=${page}&pageSize=${pageSize}`,
      showErrorToast: false,
    }),
  create: (groupId: string, input: CreatePlanInput, key: string) =>
    request<Plan, CreatePlanInput>({
      path: `/groups/${encodeURIComponent(groupId)}/plans`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  update: (id: string, input: UpdatePlanInput) =>
    request<Plan, UpdatePlanInput>({
      path: planPath(id, '/update'),
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),
  transition: (id: string, action: 'publish' | 'end' | 'archive') =>
    request<Plan>({ path: planPath(id, `/${action}`), method: 'POST', showErrorToast: false }),
  bind: (id: string, activityId: string, _legacyRequiredInPlan = false) =>
    request<Plan, { requiredInPlan: boolean }>({
      path: planPath(id, `/tasks/${encodeURIComponent(activityId)}/bind`),
      method: 'POST',
      data: { requiredInPlan: false },
      showErrorToast: false,
    }),
  setRequired: (id: string, activityId: string, _legacyRequiredInPlan: boolean) =>
    request<Plan, { requiredInPlan: boolean }>({
      path: planPath(id, `/tasks/${encodeURIComponent(activityId)}/required`),
      method: 'POST',
      data: { requiredInPlan: false },
      showErrorToast: false,
    }),
  unbind: (id: string, activityId: string) =>
    request<Plan>({
      path: planPath(id, `/tasks/${encodeURIComponent(activityId)}/unbind`),
      method: 'POST',
      showErrorToast: false,
    }),
};
