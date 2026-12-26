import { ActivityRules, ActivityType, defaultRules, toWritableRules, WritableActivityRules } from './activities';
import { request } from './http';

export type TemplateScope = 'OFFICIAL' | 'PERSONAL' | 'GROUP';
export type TemplateStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export interface TemplateCategory {
  id: string;
  code: string;
  name: string;
  displayOrder: number;
}

export interface TemplateRuleSnapshot {
  timezone: string;
  visibility?: string;
  joinPolicy?: string;
  rules: ActivityRules;
}

export interface ActivityTemplate {
  id: string;
  scope: TemplateScope;
  activityType: ActivityType;
  groupId: string | null;
  categoryId: string;
  name: string;
  description: string | null;
  titleTemplate: string;
  ruleSnapshot: TemplateRuleSnapshot;
  status: TemplateStatus;
  version: number;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TemplatePage {
  items: ActivityTemplate[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateTemplateInput {
  scope: TemplateScope;
  groupId?: string;
  categoryId: string;
  activityType: ActivityType;
  name: string;
  description?: string;
  titleTemplate: string;
  timezone?: string;
  visibility?: string;
  joinPolicy?: string;
  rules?: ActivityRules | WritableActivityRules;
}

export type UpdateTemplateInput = Partial<Omit<CreateTemplateInput, 'scope' | 'groupId' | 'activityType'>>;

function writableTemplateInput<T extends { rules?: ActivityRules | WritableActivityRules }>(input: T) {
  if (!input.rules) return input;
  const rules = input.rules as ActivityRules;
  return { ...input, rules: {
    ...toWritableRules(rules),
    dailyStartTime: rules.dailyStartTime,
    dailyEndTime: rules.dailyEndTime,
  } };
}

export interface CreateFromTemplateInput {
  title?: string;
  groupId?: string;
  targetCheckinDays: number;
}

export interface TemplateListQuery {
  scope?: TemplateScope;
  categoryId?: string;
  activityType?: ActivityType;
  page?: number;
  pageSize?: number;
}

export function canMaintainTemplate(scope: TemplateScope): boolean {
  return scope === 'PERSONAL' || scope === 'GROUP';
}

export function templateScopeLabel(scope: TemplateScope): string {
  if (scope === 'OFFICIAL') return '官方';
  if (scope === 'PERSONAL') return '个人';
  return '圈子';
}

export function validateTemplateInput(input: CreateTemplateInput): string {
  if (input.scope !== 'PERSONAL' && input.scope !== 'GROUP') return '只能创建个人或圈子模板';
  if (input.scope === 'GROUP' && !input.groupId?.trim()) return '圈子模板需要填写圈子 ID';
  if (input.scope === 'PERSONAL' && input.groupId) return '个人模板不能绑定圈子';
  if (!input.categoryId) return '请选择模板分类';
  if (Array.from(input.name.trim()).length < 2 || Array.from(input.name.trim()).length > 100) {
    return '模板名称需为 2–100 个字';
  }
  if (Array.from(input.description || '').length > 500) return '说明不能超过 500 字';
  if (Array.from(input.titleTemplate.trim()).length < 2 || Array.from(input.titleTemplate.trim()).length > 100) {
    return '活动标题模板需为 2–100 个字';
  }
  if (input.timezone && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(input.timezone)) {
    return '请输入有效 IANA 时区';
  }
  return '';
}

export function defaultTemplateRules(type: ActivityType): ActivityRules {
  return defaultRules(type);
}

function listQuery(query: TemplateListQuery): string {
  const parts = [
    `page=${query.page || 1}`,
    `pageSize=${query.pageSize || 20}`,
  ];
  if (query.scope) parts.push(`scope=${encodeURIComponent(query.scope)}`);
  if (query.categoryId) parts.push(`categoryId=${encodeURIComponent(query.categoryId)}`);
  if (query.activityType) parts.push(`activityType=${encodeURIComponent(query.activityType)}`);
  return parts.join('&');
}

export const templateService = {
  categories: () => request<{ items: TemplateCategory[] }>({ path: '/template-categories', showErrorToast: false }),
  list: (query: TemplateListQuery = {}) =>
    request<TemplatePage>({ path: `/activity-templates?${listQuery(query)}`, showErrorToast: false }),
  get: (id: string) =>
    request<ActivityTemplate>({ path: `/activity-templates/${encodeURIComponent(id)}`, showErrorToast: false }),
  create: (input: CreateTemplateInput, key: string) =>
    request<ActivityTemplate, CreateTemplateInput>({
      path: '/activity-templates',
      method: 'POST',
      data: writableTemplateInput(input),
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  update: (id: string, input: UpdateTemplateInput) =>
    request<ActivityTemplate, UpdateTemplateInput>({
      path: `/activity-templates/${encodeURIComponent(id)}/update`,
      method: 'POST',
      data: writableTemplateInput(input),
      showErrorToast: false,
    }),
  archive: (id: string) =>
    request<ActivityTemplate>({
      path: `/activity-templates/${encodeURIComponent(id)}/archive`,
      method: 'POST',
      showErrorToast: false,
    }),
  createActivity: (id: string, input: CreateFromTemplateInput, key: string) =>
    request<import('./activities').Activity, CreateFromTemplateInput>({
      path: `/activity-templates/${encodeURIComponent(id)}/create-activity`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
};
