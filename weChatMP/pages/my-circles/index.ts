import { ROUTES } from '../../constants/routes';
import {
  groupService,
  roleOrPendingLabel,
  type Group,
} from '../../services/groups';
import { AppError } from '../../services/http';
import { isCoverPlaceholder, resolvePreviewUrl } from '../../services/profile-media';

interface MineRow extends Group {
  coverUrl: string;
  roleLabel: string;
  isOwner: boolean;
  isPlaceholder: boolean;
  nameInitial: string;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_INVALID') return '请先登录';
    return error.message;
  }
  return '圈子列表暂时无法加载';
}

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '圈';
}

function matchQuery(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (name || '').toLowerCase().includes(q);
}

Page({
  data: {
    loading: false,
    error: '',
    query: '',
    items: [] as MineRow[],
    filteredItems: [] as MineRow[],
    page: 1,
    hasMore: false,
  },

  onLoad(query: Record<string, string | undefined>) {
    const q = (query.q || '').trim();
    if (q) this.setData({ query: q });
  },

  onShow() {
    void this.fetch(1);
  },

  onQuery(event: WechatMiniprogram.Input) {
    const query = event.detail.value;
    this.setData({
      query,
      filteredItems: this.data.items.filter((item) => matchQuery(item.name, query)),
    });
  },

  onSearch() {
    this.setData({
      filteredItems: this.data.items.filter((item) => matchQuery(item.name, this.data.query)),
    });
  },

  reload() {
    void this.fetch(1);
  },

  more() {
    if (!this.data.hasMore || this.data.loading) return;
    void this.fetch(this.data.page + 1);
  },

  openGroup(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(id)}` });
  },

  createGroup() {
    wx.navigateTo({ url: ROUTES.groupCreate });
  },

  async fetch(page: number) {
    this.setData({ loading: true, error: '' });
    try {
      const result = await groupService.mine(page, 20);
      const rows = await Promise.all(
        result.items.map(async (item) => {
          const coverUrl = await resolvePreviewUrl(item.coverFileId);
          return {
            ...item,
            coverUrl,
            roleLabel: roleOrPendingLabel(item),
            isOwner: item.myRole === 'OWNER',
            isPlaceholder: isCoverPlaceholder(coverUrl),
            nameInitial: nameInitial(item.name),
          };
        }),
      );
      const items = page === 1 ? rows : [...this.data.items, ...rows];
      this.setData({
        items,
        filteredItems: items.filter((item) => matchQuery(item.name, this.data.query)),
        page,
        hasMore: page * result.pageSize < result.total,
      });
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
    }
  },
});
