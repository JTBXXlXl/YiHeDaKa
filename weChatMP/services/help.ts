import { request, AppError } from './http';

/** 与 BE / PM 首发版本一致；升版时改此常量并配合服务端 currentGuideVersion */
export const CURRENT_GUIDE_VERSION = 1;

export interface HelpCategory {
  id: string;
  code: string;
  name: string;
  displayOrder: number;
}

export interface HelpArticleSummary {
  id: string;
  code: string;
  categoryId: string;
  title: string;
  displayOrder: number;
  publishedAt?: string | null;
  updatedAt?: string;
}

export interface HelpArticleDetail extends HelpArticleSummary {
  content: string;
  keywords?: string[];
}

export interface HelpArticlePage {
  items: HelpArticleSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export type GuideStatus = 'COMPLETED' | 'DISMISSED';

export interface OnboardingGuideState {
  currentGuideVersion: number;
  guideVersion: number | null;
  guideStatus: GuideStatus | string | null;
  updatedAt?: string | null;
  shouldShow: boolean;
}

export interface GuideStep {
  step: number;
  title: string;
  body: string;
}

export const helpCopy = {
  homeTitle: '帮助中心',
  searchPlaceholder: '搜索问题关键词',
  emptyCategory: '暂时没有内容，请稍后再看',
  emptySearch: '没有找到相关问题，试试其他关键词或联系小程序客服',
  unavailable: '帮助内容暂时无法加载',
  notFound: '内容不存在或已下线',
  guideSkip: '跳过引导',
  guideNext: '下一步',
  guideDone: '开始使用',
} as const;

export const GUIDE_STEPS: GuideStep[] = [
  {
    step: 1,
    title: '欢迎使用 EasyHe',
    body: '用打卡记录学习习惯；进度与记录以服务端为准；提醒需本人授权一次性订阅（加入/打卡等操作会自动申请额度）。',
  },
  {
    step: 2,
    title: '首页看今日进度',
    body: '查看待完成与已完成，并进入进行中的活动。',
  },
  {
    step: 3,
    title: '创建或加入',
    body: '可创建个人活动，或通过邀请链接/码加入圈子。',
  },
  {
    step: 4,
    title: '提交打卡',
    body: '按任务规则组合文字、附件等内容；附件上传完成后再提交。',
  },
  {
    step: 5,
    title: '需要帮助时',
    body: '在「我的」打开「帮助」查找问题；需要人工协助时，可在帮助页底部联系小程序客服。',
  },
];

export function mapHelpError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 404) return helpCopy.notFound;
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return helpCopy.unavailable;
}

export function shouldShowOnboarding(state?: OnboardingGuideState | null): boolean {
  if (!state) return false;
  if (typeof state.shouldShow === 'boolean') return state.shouldShow;
  const current = Number(state.currentGuideVersion) || CURRENT_GUIDE_VERSION;
  const answered = state.guideVersion == null ? 0 : Number(state.guideVersion);
  return answered < current;
}

export type HelpManageStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | string;

export interface HelpManageArticle extends HelpArticleSummary {
  status?: HelpManageStatus;
  content?: string;
}

export interface HelpManageArticlePage {
  items: HelpManageArticle[];
  total: number;
  page: number;
  pageSize: number;
}

export const helpService = {
  categories() {
    return request<HelpCategory[]>({
      path: '/help/categories',
      showErrorToast: false,
    });
  },
  articles(input: { categoryCode?: string; q?: string; page?: number; pageSize?: number } = {}) {
    return request<HelpArticlePage>({
      path: '/help/articles',
      method: 'GET',
      data: {
        categoryCode: input.categoryCode,
        q: input.q,
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 20,
      },
      showErrorToast: false,
    });
  },
  article(id: string) {
    return request<HelpArticleDetail>({
      path: `/help/articles/${encodeURIComponent(id)}`,
      showErrorToast: false,
    });
  },
  getGuide() {
    return request<OnboardingGuideState>({
      path: '/me/onboarding-guide',
      showErrorToast: false,
    });
  },
  putGuide(guideStatus: GuideStatus, guideVersion = CURRENT_GUIDE_VERSION) {
    return request<OnboardingGuideState, { guideStatus: GuideStatus; guideVersion: number }>({
      path: '/me/onboarding-guide',
      method: 'PUT',
      data: { guideStatus, guideVersion },
      showErrorToast: false,
    });
  },
  /** M7-BE-01 / FE-04：仅 PLATFORM_SUPER */
  manageArticles(input: { page?: number; pageSize?: number; status?: string; q?: string } = {}) {
    return request<HelpManageArticlePage>({
      path: '/help/manage/articles',
      method: 'GET',
      data: {
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 20,
        status: input.status || undefined,
        q: input.q || undefined,
      },
      showErrorToast: false,
    });
  },
  patchManageArticle(
    id: string,
    body: { status?: HelpManageStatus; title?: string; content?: string; displayOrder?: number },
  ) {
    return request<HelpManageArticle, typeof body>({
      path: `/help/manage/articles/${encodeURIComponent(id)}`,
      method: 'PATCH',
      data: body,
      showErrorToast: false,
    });
  },
};
