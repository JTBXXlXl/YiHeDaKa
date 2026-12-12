import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import { canManageGroup, groupService } from '../../services/groups';
import {
  activityService,
  participationListHint,
  type Activity,
} from '../../services/activities';

const PAGE_SIZE = 20;

type StatusTone = 'active' | 'draft' | 'ended';

interface TaskRow extends Activity {
  participationHint: string;
  statusLabel: string;
  statusTone: StatusTone;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '圈子不存在或无权查看';
    if (error.code === 'FORBIDDEN') return '当前角色无权查看独立任务';
    return error.message;
  }
  return '独立任务加载失败，请检查网络后重试';
}

function statusMeta(status: string): { statusLabel: string; statusTone: StatusTone } {
  if (status === 'PUBLISHED') return { statusLabel: '进行中', statusTone: 'active' };
  if (status === 'DRAFT') return { statusLabel: '草稿', statusTone: 'draft' };
  return { statusLabel: '已结束', statusTone: 'ended' };
}

function mapRow(item: Activity): TaskRow {
  const meta = statusMeta(item.status);
  return {
    ...item,
    participationHint: participationListHint(item),
    statusLabel: meta.statusLabel,
    statusTone: meta.statusTone,
  };
}

Page({
  data: {
    groupId: '',
    groupName: '',
    canManage: false,
    loading: true,
    error: '',
    items: [] as TaskRow[],
    page: 1,
    hasMore: false,
    total: 0,
    publishedCount: 0,
  },
  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '' });
  },
  onShow() {
    if (this.data.groupId) void this.reload();
  },
  onReachBottom() {
    if (!this.data.hasMore || this.data.loading) return;
    void this.fetch(this.data.page + 1);
  },
  async reload() {
    await this.fetch(1);
  },
  async fetch(page: number) {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: page === 1 ? '' : this.data.error });
    try {
      if (page === 1) {
        const group = await groupService.get(this.data.groupId);
        const groupName = group.name || '';
        this.setData({
          canManage: canManageGroup(group),
          groupName,
        });
        wx.setNavigationBarTitle({ title: '独立任务' });
      }
      const result = await activityService.list(page, undefined, PAGE_SIZE, undefined, this.data.groupId);
      const rows = (result.items || []).filter((item) => !item.planId).map(mapRow);
      const items = page === 1 ? rows : [...this.data.items, ...rows];
      this.setData({
        items,
        page,
        hasMore: page * result.pageSize < result.total,
        total: items.length,
        publishedCount: items.filter((item) => item.status === 'PUBLISHED').length,
        error: '',
      });
    } catch (error) {
      if (page === 1) {
        this.setData({ items: [], page: 0, hasMore: false, total: 0, publishedCount: 0, error: errorText(error) });
      } else {
        this.setData({ error: errorText(error) });
      }
    } finally {
      this.setData({ loading: false });
    }
  },
  openTask(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },
  createTask() {
    if (!this.data.canManage) return;
    wx.navigateTo({
      url: `${ROUTES.activityCreate}?groupId=${encodeURIComponent(this.data.groupId)}`,
    });
  },
});
