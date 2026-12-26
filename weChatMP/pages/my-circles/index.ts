import { captureAccountCacheScope, isCurrentAccountCacheScope, readAccountCache, writeAccountCache, removeAccountCache, type AccountCacheScope } from '../../utils/account-cache';
import { ROUTES } from '../../constants/routes';
import {
  groupService,
  roleOrPendingLabel,
  type Group,
} from '../../services/groups';
import { AppError } from '../../services/http';
import { isCoverPlaceholder, resolvePreviewUrl } from '../../services/profile-media';

const PAGE_SIZE = 10;
const CACHE_TTL = 5 * 60 * 1000;
interface CirclePagesCache { savedAt: number; total: number; pages: Record<string, Group[]>; }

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
  scope: null as AccountCacheScope | null,
  active: false,
  fetchSeq: 0,
  cached: { savedAt: 0, total: 0, pages: {} } as CirclePagesCache,
  data: {
    loading: false,
    error: '',
    query: '',
    items: [] as MineRow[],
    filteredItems: [] as MineRow[],
    page: 1,
    hasMore: false,
    loadArmed: false,
  },

  onLoad(query: Record<string, string | undefined>) {
    const q = (query.q || '').trim();
    if (q) this.setData({ query: q });
  },

  onShow() {
    this.active = true;
    this.scope = captureAccountCacheScope();
    const cached = readAccountCache<CirclePagesCache>('my-circles', 'list', this.scope);
    this.cached = cached && Date.now() - cached.savedAt < CACHE_TTL && cached.pages?.['1']
      ? cached : { savedAt: 0, total: 0, pages: {} };
    this.setData({ items: [], filteredItems: [], page: 1, hasMore: false, loading: false, loadArmed: false, error: '' });
    void this.fetch(1);
  },

  onHide() { this.active = false; this.fetchSeq++; this.setData({ loading: false }); },
  onUnload() { this.active = false; this.fetchSeq++; },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loading) return;
    if (!this.data.loadArmed) { this.setData({ loadArmed: true }); return; }
    this.more();
  },

  async onPullDownRefresh() {
    this.fetchSeq++;
    this.cached = { savedAt: 0, total: 0, pages: {} };
    removeAccountCache('my-circles', 'list', this.scope);
    this.setData({ loading: false, loadArmed: false });
    try { await this.fetch(1); } finally { wx.stopPullDownRefresh(); }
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
    if (this.data.loading || !this.active) return;
    const scope = this.scope;
    if (!isCurrentAccountCacheScope(scope)) {
      this.setData({ error: '请先登录', items: [], filteredItems: [], hasMore: false });
      return;
    }
    const seq = ++this.fetchSeq;
    const current = () => this.active && seq === this.fetchSeq && isCurrentAccountCacheScope(scope);
    this.setData({ loading: true, error: '', loadArmed: false });
    try {
      let groups = this.cached.pages[String(page)];
      if (!groups) {
        const result = await groupService.mine(page, PAGE_SIZE);
        if (!current()) return;
        groups = result.items;
        this.cached = {
          savedAt: this.cached.savedAt || Date.now(),
          total: result.total,
          pages: { ...this.cached.pages, [String(page)]: groups },
        };
        writeAccountCache('my-circles', 'list', this.cached, scope);
      }
      const rows = await Promise.all(groups.map(async (item) => {
        let coverUrl = '';
        try { coverUrl = await resolvePreviewUrl(item.coverFileId); } catch { /* Keep the circle available if its image fails. */ }
        return { ...item, coverUrl, roleLabel: roleOrPendingLabel(item), isOwner: item.myRole === 'OWNER',
          isPlaceholder: isCoverPlaceholder(coverUrl), nameInitial: nameInitial(item.name) };
      }));
      if (!current()) return;
      const seen = new Set(page === 1 ? [] : this.data.items.map(item => item.id));
      const items = page === 1 ? rows : [...this.data.items, ...rows.filter(item => !seen.has(item.id))];
      this.setData({ items, filteredItems: items.filter(item => matchQuery(item.name, this.data.query)), page,
        hasMore: groups.length > 0 && page * PAGE_SIZE < this.cached.total });
    } catch (error) {
      if (current()) this.setData({ error: errorText(error), loadArmed: page > 1 });
    } finally {
      if (current()) this.setData({ loading: false });
    }
  },
});
