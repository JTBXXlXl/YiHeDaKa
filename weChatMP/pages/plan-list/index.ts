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

Page({
  data: {
    groupId: '',
    groupName: '',
    canManage: false,
    loading: true,
    error: '',
    items: [] as PlanRow[],
    page: 1,
    hasMore: false,
    total: 0,
    publishedCount: 0,
    taskTotal: 0,
  },
  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '' });
  },
  onShow() {
    if (this.data.groupId) void this.reload();
  },
  async reload() {
    await this.fetch(1);
  },
  async more() {
    if (!this.data.hasMore || this.data.loading) return;
    await this.fetch(this.data.page + 1);
  },
  async fetch(page: number) {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      if (page === 1) {
        const group = await groupService.get(this.data.groupId);
        const groupName = group.name || '';
        this.setData({
          canManage: canManageGroup(group),
          groupName,
        });
        wx.setNavigationBarTitle({ title: '圈子计划' });
      }
      const result = await planService.list(this.data.groupId, page, 20);
      const rows = result.items.map((item) => ({
        ...item,
        statusLabel: planStatusLabel(item.status),
        rangeText: item.endDate ? `${item.startDate} ~ ${item.endDate}` : `${item.startDate} 起`,
        statusTone: statusTone(item.status),
      }));
      const items = page === 1 ? rows : [...this.data.items, ...rows];
      const stats = summarize(items);
      this.setData({
        items,
        page,
        hasMore: page * result.pageSize < result.total,
        total: result.total,
        publishedCount: stats.publishedCount,
        taskTotal: stats.taskTotal,
      });
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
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
