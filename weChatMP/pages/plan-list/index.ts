import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import { canManageGroup, groupService } from '../../services/groups';
import {
  planService,
  planStatusLabel,
  type Plan,
  type PlanStatus,
} from '../../services/plans';
import { mapPlanError } from '../../services/plans';

type StatusTone = 'active' | 'draft' | 'ended' | 'archived';

interface PlanRow extends Plan {
  statusLabel: string;
  rangeText: string;
  statusTone: StatusTone;
}

/** 首屏最多渲染条数 */
const INITIAL_BATCH = 7;
/** 触底每次追加条数 / 接口单次 pageSize */
const MORE_BATCH = 5;
const API_PAGE_SIZE = 5;
/** 与 .plan-row min-height 对齐，列表可视区约 7 行 */
const ROW_HEIGHT_RPX = 228;
const SCROLL_HEIGHT_RPX = INITIAL_BATCH * ROW_HEIGHT_RPX;

function errorText(error: unknown): string {
  if (error instanceof AppError) return mapPlanError(error);
  return '计划列表加载失败，请检查网络后重试';
}

function statusTone(status: PlanStatus | string): StatusTone {
  if (status === 'PUBLISHED') return 'active';
  if (status === 'DRAFT') return 'draft';
  if (status === 'ENDED') return 'ended';
  return 'archived';
}

function summarize(items: PlanRow[]) {
  return {
    publishedCount: items.filter((item) => item.status === 'PUBLISHED').length,
    taskTotal: items.reduce((sum, item) => sum + (item.taskCount || 0), 0),
  };
}

function displayDate(value: string): string {
  return value ? value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : '';
}

function mapPlanRow(item: Plan): PlanRow {
  return {
    ...item,
    statusLabel: planStatusLabel(item.status),
    rangeText: item.endDate
      ? `${displayDate(item.startDate)} ~ ${displayDate(item.endDate)}`
      : `${displayDate(item.startDate)} 起`,
    statusTone: statusTone(item.status),
  };
}

Page({
  /** 已加载计划缓存，避免重复请求同一页 */
  planCache: [] as PlanRow[],
  apiNextPage: 1,
  totalCached: 0,
  apiHasMore: true,
  displayCount: 0,

  data: {
    groupId: '',
    groupName: '',
    canManage: false,
    loading: true,
    loadingMore: false,
    error: '',
    items: [] as PlanRow[],
    hasMore: false,
    total: 0,
    publishedCount: 0,
    taskTotal: 0,
    scrollHeight: SCROLL_HEIGHT_RPX,
  },

  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '' });
  },

  onShow() {
    if (this.data.groupId) void this.reload();
  },

  async reload() {
    this.planCache = [];
    this.apiNextPage = 1;
    this.totalCached = 0;
    this.apiHasMore = true;
    this.displayCount = 0;
    await this.fetchBatch(true);
  },

  onPlanScrollToLower() {
    void this.fetchBatch(false);
  },

  applyDisplay() {
    const items = this.planCache.slice(0, this.displayCount);
    const stats = summarize(this.planCache);
    const hasMore = this.displayCount < this.totalCached || this.apiHasMore;
    this.setData({
      items,
      hasMore,
      total: this.totalCached,
      publishedCount: stats.publishedCount,
      taskTotal: stats.taskTotal,
    });
  },

  async ensureCache(needed: number) {
    while (this.planCache.length < needed && this.apiHasMore) {
      const result = await planService.list(this.data.groupId, this.apiNextPage, API_PAGE_SIZE);
      const pageItems = result.items || [];
      // 已归档计划不在列表展示
      const rows = pageItems.filter((item) => item.status !== 'ARCHIVED').map(mapPlanRow);
      const seen = new Set(this.planCache.map((item) => item.id));
      for (const row of rows) {
        if (!seen.has(row.id)) this.planCache.push(row);
      }
      this.totalCached = this.planCache.length;
      this.apiNextPage += 1;
      if (!pageItems.length || pageItems.length < API_PAGE_SIZE) {
        this.apiHasMore = false;
        break;
      }
    }
  },

  async fetchBatch(reset: boolean) {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    if (!reset && (this.data.loadingMore || !this.data.hasMore)) return;

    const target = reset ? INITIAL_BATCH : this.displayCount + MORE_BATCH;

    if (!reset && this.planCache.length >= target) {
      this.displayCount = Math.min(target, this.totalCached || this.planCache.length);
      this.applyDisplay();
      return;
    }

    this.setData({
      loading: reset && this.planCache.length === 0,
      loadingMore: !reset,
      error: '',
    });
    try {
      if (reset || this.apiNextPage === 1) {
        const group = await groupService.get(this.data.groupId);
        this.setData({
          canManage: canManageGroup(group),
          groupName: group.name || '',
        });
        wx.setNavigationBarTitle({ title: '圈子计划' });
      }

      await this.ensureCache(target);
      this.displayCount = Math.min(target, this.planCache.length);
      this.applyDisplay();
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  openPlan(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.planDetail}?id=${encodeURIComponent(id)}` });
  },

  createPlan() {
    if (!this.data.canManage) return;
    wx.navigateTo({
      url: `${ROUTES.planCreate}?groupId=${encodeURIComponent(this.data.groupId)}`,
    });
  },
});
