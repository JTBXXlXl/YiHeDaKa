import { APP_THEMES, DEFAULT_THEME, THEME_CATEGORIES, findTheme } from '../../constants/themes';
import { getTheme } from '../../utils/theme';
import { saveTheme } from '../../services/themes';
import { authStore } from '../../stores/auth';
import { showToast } from '../../utils/ui-overlay';

Page({
  data: {
    categories: THEME_CATEGORIES,
    category: DEFAULT_THEME.category,
    themes: APP_THEMES.filter(theme => theme.category === DEFAULT_THEME.category),
    activeId: DEFAULT_THEME.id,
    preview: DEFAULT_THEME,
    canApply: false,
    saving: false,
  },
  onShow() {
    const theme = getTheme();
    this.setData({ activeId: theme.id, preview: theme, canApply: false,
      category: theme.category, themes: APP_THEMES.filter(item => item.category === theme.category) });
  },
  selectCategory(event: WechatMiniprogram.TouchEvent) {
    if (this.data.saving) return;
    const category = event.currentTarget.dataset.id;
    if (category !== 'simple' && category !== 'cartoon') return;
    const themes = APP_THEMES.filter(theme => theme.category === category);
    const preview = themes.find(theme => theme.id === this.data.activeId) || themes[0];
    this.setData({ category, themes, preview, canApply: preview.id !== this.data.activeId });
  },
  selectTheme(event: WechatMiniprogram.TouchEvent) {
    if (this.data.saving) return;
    const theme = findTheme(event.currentTarget.dataset.id);
    if (!theme) return;
    this.setData({ preview: theme, canApply: theme.id !== this.data.activeId });
  },
  async applyTheme() {
    if (!this.data.canApply || this.data.saving) return;
    const themeId = this.data.preview.id;
    const version = authStore.getSessionVersion();
    this.setData({ saving: true });
    try {
      if (!await saveTheme(themeId)) {
        showToast({ title: authStore.getState().isAuthenticated ? '账号主题已保存，本机应用失败，请重试' : '主题未保存，请重试', icon: 'none' });
        return;
      }
      this.setData({ activeId: themeId, canApply: false });
      showToast({ title: '主题已切换', icon: 'success' });
    } catch {
      if (authStore.isCurrentSession(version)) showToast({ title: '主题保存失败，请重试', icon: 'none' });
    } finally {
      this.setData({ saving: false });
    }
  },
});
