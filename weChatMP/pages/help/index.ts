import { ROUTES } from '../../constants/routes';
import {
  helpCopy,
  type HelpArticleSummary,
  type HelpCategory,
} from '../../services/help';
import { HELP_CATEGORIES, listHelpArticles } from '../../services/help-content';

Page({
  data: {
    loading: false,
    searching: false,
    error: '',
    mode: 'browse' as 'browse' | 'search',
    keyword: '',
    categories: [] as HelpCategory[],
    articles: [] as HelpArticleSummary[],
    activeCategory: '',
    activeCategoryName: '',
    searchPlaceholder: helpCopy.searchPlaceholder as string,
    emptyCategory: helpCopy.emptyCategory as string,
    emptySearch: helpCopy.emptySearch as string,
  },

  onLoad(options: { categoryCode?: string; q?: string }) {
    void this.bootstrap(options);
  },

  onPullDownRefresh() {
    void this.bootstrap({
      categoryCode: this.data.activeCategory || undefined,
      q: this.data.mode === 'search' ? this.data.keyword : undefined,
    }).finally(() => wx.stopPullDownRefresh());
  },

  async bootstrap(options: { categoryCode?: string; q?: string } = {}) {
    this.setData({ categories: HELP_CATEGORIES, loading: false, error: '' });
    const q = String(options.q || '').trim();
    if (q) {
      this.setData({ keyword: q });
      await this.runSearch(q);
      return;
    }
    const code = String(options.categoryCode || '').trim();
    if (code) {
      const found = HELP_CATEGORIES.find((row) => row.code === code);
      await this.loadCategory(code, found?.name || code);
    }
  },

  onKeyword(event: WechatMiniprogram.Input) {
    this.setData({ keyword: event.detail.value });
  },

  onSearch() {
    const q = String(this.data.keyword || '').trim();
    void this.runSearch(q);
  },

  async runSearch(q: string) {
    if (!q) {
      this.setData({
        mode: 'search',
        articles: [],
        activeCategory: '',
        activeCategoryName: '',
      });
      return;
    }
    this.setData({
      searching: false,
      error: '',
      mode: 'search',
      articles: listHelpArticles(undefined, q),
      activeCategory: '',
      activeCategoryName: '',
    });
  },

  clearSearch() {
    this.setData({
      mode: 'browse',
      keyword: '',
      articles: [],
      activeCategory: '',
      activeCategoryName: '',
    });
  },

  openCategory(event: WechatMiniprogram.TouchEvent) {
    const code = String(event.currentTarget.dataset.code || '');
    const name = String(event.currentTarget.dataset.name || '');
    if (!code) return;
    void this.loadCategory(code, name);
  },

  async loadCategory(code: string, name: string) {
    this.setData({
      mode: 'browse',
      activeCategory: code,
      activeCategoryName: name,
      error: '',
      searching: false,
      articles: listHelpArticles(code),
    });
  },

  openArticle(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({
      url: `${ROUTES.helpArticle}?id=${encodeURIComponent(id)}`,
    });
  },

});
