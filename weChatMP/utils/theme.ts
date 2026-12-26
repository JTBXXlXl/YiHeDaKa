import { DEFAULT_THEME, INITIAL_THEME, findTheme, themeStyle, AppTheme } from '../constants/themes';
import { themeIcons } from '../constants/theme-icons';
import { pageThemeScene } from '../constants/theme-scenes';
import { themeImages } from '../constants/theme-images';
import { themeLogin } from '../constants/theme-login';

export const THEME_STORAGE_KEY = 'easyhe_appearance_theme';
let themeRevision = 0;
export function getThemeRevision(): number { return themeRevision; }
interface ThemePage {
  route?: string;
  setData(data: Record<string, unknown>): void;
}

export function getTheme(): AppTheme {
  try {
    const stored = wx.getStorageSync(THEME_STORAGE_KEY);
    return stored ? findTheme(stored) || DEFAULT_THEME : INITIAL_THEME;
  }
  catch { return DEFAULT_THEME; }
}

export function themeData(theme: AppTheme) {
  return { appThemeId: theme.id, appThemeName: theme.name, appThemeCategory: theme.category,
    appThemeClass: theme.category === 'cartoon' ? `cartoon-theme cartoon-theme--${theme.id}` : '',
    appThemeArtBase: theme.id === 'peach-soda' ? '/assets/peach-soda' : '/assets/cartoon',
    appThemeStyle: themeStyle(theme), appThemeControl: theme.control, appThemeIcons: themeIcons(theme.id),
    appThemeImages: themeImages(theme.id), appThemeLogin: themeLogin(theme.id) };
}

export function applyPageTheme(page: ThemePage, theme = getTheme()): void {
  const scene = pageThemeScene(page.route, theme.id);
  page.setData({ ...themeData(theme), appThemeScene: scene.scene, appThemeSceneTitle: scene.title,
    appThemeSceneSubtitle: scene.subtitle, appThemeSceneCompact: !!scene.compact });
}

function refreshCustomTabBar(page: ThemePage): void {
  try {
    const bar = (page as ThemePage & { getTabBar?: () => { refreshTheme?: () => void } }).getTabBar?.();
    bar?.refreshTheme?.();
  } catch { /* custom tab bar may be absent */ }
}

function applyChrome(page: ThemePage, theme: AppTheme): void {
  // Custom-navigation pages inherit the same background through CSS variables.
  wx.setNavigationBarColor?.({ frontColor: '#000000', backgroundColor: theme.background, fail() {} });
  wx.setBackgroundColor?.({ backgroundColor: theme.background, backgroundColorTop: theme.background, backgroundColorBottom: theme.background, fail() {} });
  if (page.route === 'pages/circles/index' || page.route === 'pages/profile/index') {
    const cartoon = theme.category === 'cartoon';
    const tabBg = theme.id === 'peach-soda' ? '#FFF5F7' : cartoon ? '#FFFBEB' : '#FFFFFF';
    const tabColor = theme.id === 'peach-soda' ? '#8A6570' : cartoon ? '#655B4D' : '#62657A';
    wx.setTabBarStyle?.({ color: tabColor, selectedColor: theme.strong, backgroundColor: tabBg, borderStyle: 'white', fail() {} });
    ['group', 'user'].forEach((icon, index) => {
      const suffix = theme.id === DEFAULT_THEME.id ? 'v4-selected' : `${theme.id}-selected`;
      const neutral = cartoon
        ? `assets/tab/${icon}-${theme.id}-neutral.png`
        : `assets/tab/${icon}-v4-neutral.png`;
      wx.setTabBarItem?.({ index, iconPath: neutral, selectedIconPath: `assets/tab/${icon}-${suffix}.png`, fail() {} });
    });
    refreshCustomTabBar(page);
  }
}

/** Store first: a failed storage write never applies a theme that cannot be remembered. */
export function setTheme(id: string): boolean {
  const theme = findTheme(id);
  if (!theme) return false;
  try { wx.setStorageSync(THEME_STORAGE_KEY, theme.id); }
  catch { return false; }
  themeRevision++;
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
  pages.forEach((page) => applyPageTheme(page, theme));
  const current = pages[pages.length - 1];
  if (current) applyChrome(current, theme);
  return true;
}

/** Presentation-only lifecycle wrapper; existing arguments, context and return values survive. */
export function installAppTheme(): void {
  const originalPage = Page;
  const themedPage: typeof Page = (options) => {
    const onLoad = options.onLoad;
    const onShow = options.onShow;
    return originalPage({
      ...options,
      data: { ...options.data, ...themeData(getTheme()) },
      onLoad(query) {
        applyPageTheme(this);
        if (onLoad) return onLoad.call(this, query);
      },
      onShow() {
        const theme = getTheme();
        applyPageTheme(this, theme);
        applyChrome(this, theme);
        if (onShow) return onShow.call(this);
      },
    });
  };
  Object.assign(themedPage, originalPage);
  Page = themedPage;
}
