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
  tip: string;
}

export const helpCopy = {
  homeTitle: '帮助中心',
  searchPlaceholder: '搜索问题，如加入圈子、上传失败',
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
    step: 1, title: '欢迎使用 EasyHe',
    body: '我是小禾。一起开个读书圈，试着完成第一条阅读打卡吧！',
    tip: '练习只在本页生效，退出后清空。不会加入真实圈子，也不会发布内容。',
  },
  {
    step: 2, title: '加入圈子',
    body: '在「圈子」搜索圈名，打开圈子详情。试着加入这个公开读书圈。',
    tip: '有些圈子需要审核。提交申请后，请等待圈主通过。',
  },
  {
    step: 3, title: '添加计划',
    body: '现在体验圈主的操作。在圈子里打开「计划」，为伙伴们定一个阅读目标。',
    tip: '普通成员可直接查看已有计划。没有「添加计划」入口时，请联系圈主。',
  },
  {
    step: 4, title: '创建活动',
    body: '在「计划内活动」中选择创建活动，设定每天的阅读时长。',
    tip: '计划和活动需要分别发布。发布活动前，请核对打卡日期和时段。',
  },
  {
    step: 5, title: '完成第一次打卡',
    body: '回到成员身份，在活动里选一句读书心得，试试提交打卡。',
    tip: '没看到成功提示？先查看活动的「今日」记录，避免重复提交。更多说明见「我的」→「帮助」。',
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
