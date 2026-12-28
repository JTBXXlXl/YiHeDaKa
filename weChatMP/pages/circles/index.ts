import { captureAccountCacheScope, isCurrentAccountCacheScope, readAccountCache, writeAccountCache, removeAccountCache } from '../../utils/account-cache';
import { env } from '../../config/env';
import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';
import {
  groupService,
  roleOrPendingLabel,
  type Group,
} from '../../services/groups';
import { AppError } from '../../services/http';
import { inboxService } from '../../services/inbox';
import { COVER_PLACEHOLDER, isCoverPlaceholder, resolvePreviewUrl } from '../../services/profile-media';
import { startVisitorTour, navigateTour, clearVisitorTour } from '../../utils/onboarding';

interface MineRow extends Group {
  coverUrl: string;
  roleLabel: string;
  isOwner: boolean;
  isPlaceholder: boolean;
  nameInitial: string;
}

interface RecommendRow extends Group {
  coverUrl: string;
  isPlaceholder: boolean;
  nameInitial: string;
  tagList: string[];
  descText: string;
  ownerLabel: string;
  ownerInitial: string;
  ownerAvatarUrl: string;
}

/** 首页预览一屏约 4 个；超出后横向滑动查看 */
const PREVIEW_VISIBLE = 4;
const MINE_PAGE_SIZE = 5;
const MINE_CACHE_TTL = 5 * 60 * 1000;
interface MinePagesCache { ownerId: string; savedAt: number; total: number; pages: Record<string, Group[]>; }
const RECOMMEND_LIMIT = 5;
const RECOMMEND_PAGE_SIZE = 30;

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_INVALID') return '请先登录';
    if (
      env.name === 'development' &&
      (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT')
    ) {
      const host = String(env.apiBaseUrl || '')
        .replace(/^https?:\/\//i, '')
        .split('/')[0];
      return host ? `${error.message}（${host}）` : error.message;
    }
    return error.message;
  }
  return '圈子列表暂时无法加载';
}

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '圈';
}

function readWindowMetrics() {
  try {
    if (typeof wx.getWindowInfo === 'function') return wx.getWindowInfo();
  } catch {
    // fall through
  }
  return wx.getSystemInfoSync();
}

Page({
  mineVersion: 0,
  mineMediaVersion: 0,
  mineDragged: false,
  mineCache: null as MinePagesCache | null,
  recommendVersion: 0,
  inboxVersion: 0,

  onHide() {
    this.mineVersion++;
    this.mineMediaVersion++;
    this.recommendVersion++;
    this.inboxVersion++;
  },

  onUnload() {
    this.mineVersion++;
    this.mineMediaVersion++;
    this.recommendVersion++;
    this.inboxVersion++;
  },

  data: {
    isAuthenticated: false,
    hasUnreadInbox: false,
    loading: false,
    error: '',
    items: [] as MineRow[],
    previewItems: [] as MineRow[],
    mineScrollable: false,
    minePage: 1,
    mineHasMore: false,
    statusBarHeight: 20,
    navBarHeight: 44,
    navHeight: 64,
    searchTop: 6,
    searchRight: 96,
    searchSize: 32,
    recommendLoading: false,
    recommendError: '',
    recommendItems: [] as RecommendRow[],
  },

  onLoad() {
    this.setupNavLayout();
  },

  onShow() {
    if (typeof this.getTabBar === 'function') {
      this.getTabBar()?.setSelected?.(0);
    }
    this.mineDragged = false;
    this.setData({ loading: false });
    const isAuthenticated = authStore.getState().isAuthenticated;
    this.setData({
      isAuthenticated,
      error: '',
    });
    if (isAuthenticated) {
      void this.loadInboxUnread();
      void this.loadMine();
    } else {
      this.inboxVersion++;
      this.mineVersion++;
      this.setData({ items: [], previewItems: [], mineScrollable: false, hasUnreadInbox: false });
    }
    startVisitorTour(isAuthenticated);
    void this.loadRecommend();
  },

  async loadInboxUnread() {
    const version = ++this.inboxVersion;
    const userId = authStore.getState().user?.id;
    try {
      const result = await inboxService.list(1, 1);
      if (version !== this.inboxVersion || userId !== authStore.getState().user?.id) return;
      this.setData({ hasUnreadInbox: result.unreadCount > 0 });
    } catch {
      // 保留当前状态，下一次进入页面时重试。
    }
  },

  setupNavLayout() {
    const windowInfo = readWindowMetrics();
    const statusBarHeight = Number(windowInfo.statusBarHeight || 20);
    const menu = wx.getMenuButtonBoundingClientRect();
    const gap = Math.max(0, menu.top - statusBarHeight);
    const navBarHeight = menu.height + gap * 2;
    const navHeight = statusBarHeight + navBarHeight;
    const searchSize = Math.max(28, Math.min(menu.height, 36));
    const searchTop = menu.top - statusBarHeight + (menu.height - searchSize) / 2;
    const searchRight = Math.max(12, (windowInfo.windowWidth || 375) - menu.left + 10);

    this.setData({
      statusBarHeight,
      navBarHeight,
      navHeight,
      searchTop,
      searchRight,
      searchSize,
    });
  },

  onMineDrag() { this.mineDragged = true; },

  onMineScrollLower() {
    if (!this.mineDragged || this.data.loading || !this.data.mineHasMore) return;
    void this.loadMine(true);
  },

  async loadMine(append = false) {
    if (this.data.loading) return;
    const version = ++this.mineVersion;
    const userId = authStore.getState().user?.id;
    const scope = captureAccountCacheScope();
    const current = () => version === this.mineVersion && userId === authStore.getState().user?.id && scope === captureAccountCacheScope();
    const page = append ? this.data.minePage + 1 : 1;
    if (!append) {
      this.mineMediaVersion++;
      const stored = readAccountCache<MinePagesCache>('my-circles', 'home-preview-5', scope);
      const cached = stored || this.mineCache;
      this.mineCache = cached && cached.ownerId === userId && Date.now() - cached.savedAt < MINE_CACHE_TTL
        ? cached : { ownerId: userId || '', savedAt: Date.now(), total: 0, pages: {} };
    }
    const mediaVersion = this.mineMediaVersion;
    this.setData({ loading: true, error: '' });
    try {
      let groups = this.mineCache?.pages[String(page)];
      let total = this.mineCache?.total || 0;
      if (!groups) {
        const result = await groupService.mine(page, MINE_PAGE_SIZE);
        if (!current()) return;
        groups = result.items.slice(0, MINE_PAGE_SIZE);
        total = Number.isFinite(result.total) ? result.total : groups.length;
        this.mineCache = { ownerId: userId || '', savedAt: this.mineCache?.savedAt || Date.now(), total,
          pages: { ...this.mineCache?.pages, [String(page)]: groups } };
        if (isCurrentAccountCacheScope(scope)) writeAccountCache('my-circles', 'home-preview-5', this.mineCache, scope);
      }
      const rows = groups.map((item) => ({ ...item, coverUrl: COVER_PLACEHOLDER, roleLabel: roleOrPendingLabel(item),
        isOwner: item.myRole === 'OWNER', isPlaceholder: true, nameInitial: nameInitial(item.name) }));
      const seen = new Set(append ? this.data.items.map(item => item.id) : []);
      const incoming = rows.filter(item => !seen.has(item.id));
      const offset = append ? this.data.items.length : 0;
      const items = append ? [...this.data.items, ...incoming] : incoming;
      this.setData({ items, previewItems: items, mineScrollable: items.length > PREVIEW_VISIBLE,
        minePage: page, mineHasMore: groups.length > 0 && page * MINE_PAGE_SIZE < total });
      incoming.forEach((item, position) => {
        const index = offset + position;
        void resolvePreviewUrl(item.coverFileId).then((coverUrl) => {
          if (mediaVersion !== this.mineMediaVersion || userId !== authStore.getState().user?.id || scope !== captureAccountCacheScope() || this.data.items[index]?.id !== item.id) return;
          this.setData({ [`items[${index}].coverUrl`]: coverUrl, [`items[${index}].isPlaceholder`]: isCoverPlaceholder(coverUrl),
            [`previewItems[${index}].coverUrl`]: coverUrl, [`previewItems[${index}].isPlaceholder`]: isCoverPlaceholder(coverUrl) });
        }).catch(() => { /* A failed cover must not interrupt the circle list. */ });
      });
    } catch (error) {
      if (current()) this.setData(append ? {} : { error: errorText(error) });
    } finally {
      if (current()) this.setData({ loading: false });
    }
  },

  reloadMine() {
    this.mineCache = null;
    removeAccountCache('my-circles', 'home-preview-5', captureAccountCacheScope());
    void this.loadMine();
  },

  async loadRecommend() {
    const version = ++this.recommendVersion;
    const userId = authStore.getState().user?.id;
    const current = () => version === this.recommendVersion && userId === authStore.getState().user?.id;
    this.setData({ recommendLoading: true, recommendError: '' });
    try {
      const all: Group[] = [];
      let page = 1;
      while (current()) {
        const result = await (userId
          ? groupService.search('', page, RECOMMEND_PAGE_SIZE)
          : groupService.discover('', page, RECOMMEND_PAGE_SIZE));
        if (!current()) return;
        // 推荐仅展示可发现圈；后端 search/discover 已过滤 PRIVATE，前端再挡一层。
        all.push(...result.items.filter((item) => !item.myRole && item.visibility !== 'PRIVATE'));
        if (
          all.length >= RECOMMEND_LIMIT ||
          result.items.length < RECOMMEND_PAGE_SIZE ||
          !Number.isFinite(result.total) ||
          page * RECOMMEND_PAGE_SIZE >= result.total
        ) break;
        page++;
      }
      if (!current()) return;
      const rows = all.slice(0, RECOMMEND_LIMIT).map((item) => {
        const ownerLabel = (item.ownerNickname || '').trim() || '圈主';
        return {
          ...item,
          coverUrl: item.coverUrl || COVER_PLACEHOLDER,
          isPlaceholder: isCoverPlaceholder(item.coverUrl || COVER_PLACEHOLDER),
          nameInitial: nameInitial(item.name),
          tagList: (item.tags || []).slice(0, 3),
          descText: (item.description || '').trim(),
          ownerLabel,
          ownerInitial: nameInitial(ownerLabel),
          ownerAvatarUrl: (item.ownerAvatarUrl || '').trim(),
        };
      });
      this.setData({ recommendItems: rows });
      rows.forEach((item, index) => {
        if (!userId || item.coverUrl !== COVER_PLACEHOLDER) return;
        void resolvePreviewUrl(item.coverFileId).then((coverUrl) => {
          if (!current()) return;
          this.setData({
            [`recommendItems[${index}].coverUrl`]: coverUrl,
            [`recommendItems[${index}].isPlaceholder`]: isCoverPlaceholder(coverUrl),
          });
        }).catch(() => { /* Optional cover failures must not become unhandled rejections. */ });
      });
    } catch (error) {
      if (current()) {
        const guestUnauthorized = !userId && error instanceof AppError &&
          (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_INVALID');
        this.setData({
          recommendError: guestUnauthorized
            ? '圈子浏览服务暂未开放，请稍后重试'
            : errorText(error),
        });
      }
    } finally {
      if (current()) this.setData({ recommendLoading: false });
    }
  },

  reloadRecommend() {
    void this.loadRecommend();
  },

  openAllMine() {
    if (!this.ensureAuth()) return;
    wx.navigateTo({ url: ROUTES.myCircles });
  },

  goLogin() {
    wx.navigateTo({ url: ROUTES.login });
  },

  ensureAuth(): boolean {
    if (this.data.isAuthenticated) return true;
    this.goLogin();
    return false;
  },

  createGroup() {
    if (!this.ensureAuth()) return;
    wx.navigateTo({ url: ROUTES.groupCreate });
  },

  onTourTarget() {
    navigateTour(ROUTES.groupSearch, 0, () => this.selectComponent('#visitorTour')?.release());
  },

  /** Automator helper: wipe tour state and restart guest guide. */
  resetVisitorTourForTest() {
    clearVisitorTour();
    startVisitorTour(false);
    this.selectComponent('#visitorTour')?.refresh?.();
  },

  openSearch() {
    wx.navigateTo({ url: ROUTES.groupSearch });
  },

  openInbox() {
    if (!this.ensureAuth()) return;
    wx.navigateTo({ url: ROUTES.inbox });
  },

  openGroup(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(id)}` });
  },

  joinRecommended(event: WechatMiniprogram.TouchEvent) {
    if (!this.ensureAuth()) return;
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(id)}` });
  },

});
