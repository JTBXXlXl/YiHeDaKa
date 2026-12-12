import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import {
  ActivityTemplate,
  TemplateCategory,
  TemplateScope,
  templateScopeLabel,
  templateService,
} from '../../services/templates';
import { ActivityType } from '../../services/activities';
import { authStore } from '../../stores/auth';

type Row = ActivityTemplate & { scopeLabel: string; typeLabel: string };

Page({
  listRequestId: 0,
  categories: [] as TemplateCategory[],
  data: {
    scopeFilters: [
      { key: 'all', label: '全部' },
      { key: 'OFFICIAL', label: '官方' },
      { key: 'PERSONAL', label: '个人' },
      { key: 'GROUP', label: '圈子' },
    ],
    typeFilters: [
      { key: 'all', label: '全部' },
      { key: 'CHECKIN', label: '学习打卡' },
      { key: 'SIGNIN', label: '一键签到' },
    ],
    categoryFilters: [{ key: 'all', label: '全部' }],
    activeScope: 'all',
    activeCategory: 'all',
    activeType: 'all',
    hasActiveFilters: false,
    filterSummary: '',
    items: [] as Row[],
    loading: false,
    error: '',
    page: 1,
    hasMore: false,
  },

  onShow() {
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    void this.bootstrap();
  },

  async bootstrap() {
    try {
      const result = await templateService.categories();
      this.categories = result.items || [];
      this.setData({
        categoryFilters: [
          { key: 'all', label: '全部' },
          ...this.categories.map((item) => ({ key: item.id, label: item.name })),
        ],
      });
    } catch {
      // list can still load without categories
    }
    await this.load();
  },

  syncFilterSummary(next?: {
    activeScope?: string;
    activeCategory?: string;
    activeType?: string;
  }) {
    const activeScope = next?.activeScope ?? this.data.activeScope;
    const activeCategory = next?.activeCategory ?? this.data.activeCategory;
    const activeType = next?.activeType ?? this.data.activeType;
    const scope = this.data.scopeFilters.find((item) => item.key === activeScope)?.label || '';
    const category = this.data.categoryFilters.find((item) => item.key === activeCategory)?.label || '';
    const type = this.data.typeFilters.find((item) => item.key === activeType)?.label || '';
    const parts: string[] = [];
    if (activeScope !== 'all' && scope) parts.push(scope);
    if (activeType !== 'all' && type) parts.push(type);
    if (activeCategory !== 'all' && category) parts.push(category);
    this.setData({
      hasActiveFilters: parts.length > 0,
      filterSummary: parts.join(' · '),
    });
  },

  selectScope(event: WechatMiniprogram.TouchEvent) {
    const activeScope = (event.currentTarget.dataset as { key: string }).key;
    this.setData({ activeScope });
    this.syncFilterSummary({ activeScope });
    void this.load();
  },
  selectType(event: WechatMiniprogram.TouchEvent) {
    const activeType = (event.currentTarget.dataset as { key: string }).key;
    this.setData({ activeType });
    this.syncFilterSummary({ activeType });
    void this.load();
  },
  selectCategory(event: WechatMiniprogram.TouchEvent) {
    const activeCategory = (event.currentTarget.dataset as { key: string }).key;
    this.setData({ activeCategory });
    this.syncFilterSummary({ activeCategory });
    void this.load();
  },
  clearFilters() {
    this.setData({
      activeScope: 'all',
      activeCategory: 'all',
      activeType: 'all',
      hasActiveFilters: false,
      filterSummary: '',
    });
    void this.load();
  },

  async load() { await this.fetchPage(1); },
  async more() { await this.fetchPage(this.data.page + 1); },

  async fetchPage(page: number) {
    if (page > 1 && this.data.loading) return;
    const requestId = ++this.listRequestId;
    this.setData({ loading: true, error: '' });
    try {
      const result = await templateService.list({
        page,
        scope: this.data.activeScope === 'all' ? undefined : this.data.activeScope as TemplateScope,
        categoryId: this.data.activeCategory === 'all' ? undefined : this.data.activeCategory,
        activityType: this.data.activeType === 'all' ? undefined : this.data.activeType as ActivityType,
      });
      if (requestId !== this.listRequestId) return;
      const mapped = result.items.map((item) => ({
        ...item,
        scopeLabel: templateScopeLabel(item.scope),
        typeLabel: item.activityType === 'CHECKIN' ? '打卡' : '签到',
      }));
      this.setData({
        items: page === 1 ? mapped : [...this.data.items, ...mapped],
        page,
        hasMore: page * result.pageSize < result.total,
      });
    } catch (error) {
      if (requestId === this.listRequestId) {
        this.setData({ error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试' });
      }
    } finally {
      if (requestId === this.listRequestId) this.setData({ loading: false });
    }
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = (event.currentTarget.dataset as { id: string }).id;
    wx.navigateTo({ url: `${ROUTES.templateDetail}?id=${encodeURIComponent(id)}` });
  },

  createTemplate() {
    wx.navigateTo({ url: ROUTES.templateEdit });
  },
});
