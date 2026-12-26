export interface AppTheme {
  id: string;
  category: 'simple' | 'cartoon';
  name: string;
  mood: string;
  primary: string;
  strong: string;
  control: string;
  soft: string;
  border: string;
  accent: string;
  background: string;
  button: string;
  buttonBorder: string;
}

/** Existing palettes remain in 简约; cartoon themes add illustration and surface tokens. */
export const APP_THEMES: readonly AppTheme[] = [
  { category: 'simple', id: 'lavender', name: '晴紫 · 青柚', mood: '轻盈明快', primary: '#BDA6F2', strong: '#6042C7', control: '#9A7AD0', soft: '#F2EDFF', border: '#DACDF8', accent: '#DFF29A', background: '#F7F8FC', button: '#7452A5', buttonBorder: '#AD94CE' },
  { category: 'simple', id: 'mint', name: '薄荷 · 晨露', mood: '清透舒展', primary: '#A5DDCE', strong: '#216858', control: '#368673', soft: '#EAF7F2', border: '#BDE4D8', accent: '#F1DF9C', background: '#F6FAF8', button: '#276B5B', buttonBorder: '#83B6A8' },
  { category: 'simple', id: 'sky', name: '晴空 · 奶蓝', mood: '干净自由', primary: '#A9CCF3', strong: '#315E9D', control: '#527DB3', soft: '#EDF4FF', border: '#CBDEF5', accent: '#E5EDA6', background: '#F6F9FD', button: '#365F95', buttonBorder: '#93AED1' },
  { category: 'simple', id: 'apricot', name: '杏光 · 云白', mood: '温暖利落', primary: '#F2C9A2', strong: '#8C512B', control: '#A56D42', soft: '#FFF3E8', border: '#EDD3BB', accent: '#CEE3CD', background: '#FCF9F5', button: '#8C512B', buttonBorder: '#C4A183' },
  { category: 'simple', id: 'rose', name: '雾玫 · 石灰', mood: '柔和克制', primary: '#E6B7C8', strong: '#8E4966', control: '#A5617D', soft: '#FAEFF4', border: '#EBCFDA', accent: '#DEE9C2', background: '#FBF8FA', button: '#8C4A65', buttonBorder: '#C39AAA' },
  { category: 'simple', id: 'teal', name: '海盐 · 青瓷', mood: '清凉安静', primary: '#A3D9DF', strong: '#256775', control: '#3F8290', soft: '#EAF7F9', border: '#BCE2E8', accent: '#ECDDA9', background: '#F5FAFB', button: '#2E6672', buttonBorder: '#85B4BD' },
  { category: 'simple', id: 'iris', name: '鸢尾 · 月白', mood: '知性轻盈', primary: '#BDC2EF', strong: '#545C9F', control: '#737AB5', soft: '#F0F1FC', border: '#D4D7F1', accent: '#DFECAF', background: '#F8F9FD', button: '#545C99', buttonBorder: '#A1A7D0' },
  { category: 'simple', id: 'sage', name: '鼠尾草 · 米白', mood: '自然松弛', primary: '#C5D6AF', strong: '#526B37', control: '#70834E', soft: '#F0F5E9', border: '#D4E0C3', accent: '#EED4AD', background: '#F9FAF6', button: '#536A3D', buttonBorder: '#A0B28B' },
  { category: 'simple', id: 'coral', name: '珊瑚 · 奶油', mood: '明朗有度', primary: '#EFBAB0', strong: '#9C5146', control: '#B57165', soft: '#FFF0EC', border: '#F0D0C8', accent: '#D5E8D9', background: '#FCF8F6', button: '#965145', buttonBorder: '#C99B91' },
  { category: 'simple', id: 'lemon', name: '青柠 · 微风', mood: '清新有光', primary: '#D9E6A2', strong: '#606C2D', control: '#7B863F', soft: '#F5F8E8', border: '#E0E7BF', accent: '#BCE0DA', background: '#FAFBF6', button: '#5F6A31', buttonBorder: '#ADB782' },
  { category: 'simple', id: 'oat', name: '燕麦 · 砂岩', mood: '从容简洁', primary: '#DBCCB9', strong: '#75604C', control: '#957C61', soft: '#F7F2EB', border: '#E5DACE', accent: '#CDDCD6', background: '#FAF9F6', button: '#75604C', buttonBorder: '#BBA994' },
  { category: 'simple', id: 'lilac', name: '丁香 · 薄雾', mood: '细腻清朗', primary: '#D8BDE8', strong: '#79538F', control: '#9470AB', soft: '#F7EFFB', border: '#E7D4F0', accent: '#D9EBCA', background: '#FAF8FC', button: '#79538F', buttonBorder: '#B79CC7' },
  { category: 'cartoon', id: 'grow-together', name: '一起长大', mood: '手绘陪伴 · 一起成长', primary: '#F5D985', strong: '#55452B', control: '#75603C', soft: '#FFF5D7', border: '#D9C89D', accent: '#B8CCA0', background: '#FFFBEB', button: '#29251F', buttonBorder: '#29251F' },
  { category: 'cartoon', id: 'peach-soda', name: '蜜桃汽水', mood: '软萌气泡 · 甜度适中', primary: '#FFB7C5', strong: '#A34462', control: '#C45C78', soft: '#FFE8EE', border: '#F5C4CE', accent: '#7DD3C0', background: '#FFF5F7', button: '#A34462', buttonBorder: '#F5C4CE' },
];

export const DEFAULT_THEME = APP_THEMES[0];

/** Guests keep the established cartoon default; peach-soda is opt-in from 切换主题. */
export const INITIAL_THEME = APP_THEMES.find((theme) => theme.id === 'grow-together')!;
export const THEME_CATEGORIES = [
  { id: 'simple', name: '简约', description: '清爽配色，专注内容' },
  { id: 'cartoon', name: '卡通', description: '手绘伙伴，陪你一起成长' },
] as const;

export function findTheme(id: unknown): AppTheme | undefined {
  return APP_THEMES.find((theme) => theme.id === id);
}

function rgb(hex: string): string {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join(',');
}

export function themeStyle(theme: AppTheme): string {
  const original = theme.id === DEFAULT_THEME.id;
  const colors: Record<string, string> = {
    primary: theme.primary,
    'on-primary': original ? '#382A55' : theme.strong,
    'primary-pressed': original ? '#AE91E8' : theme.primary,
    'primary-control': theme.control,
    'primary-strong': theme.strong,
    'primary-soft': theme.soft,
    'primary-border': theme.border,
    'primary-rgb': rgb(theme.primary),
    'button-text': theme.button,
    'button-border': theme.buttonBorder,
    'button-surface': '#FFFFFF',
    'button-pressed': original ? '#F4EFFB' : theme.soft,
    'button-rgb': rgb(theme.button),
    accent: theme.accent,
    cyan: theme.strong,
    'cyan-soft': theme.soft,
    background: theme.background,
    'surface-muted': theme.background,
    'media-surface': original ? '#F5F3F9' : theme.soft,
    'media-border': original ? '#E5DFED' : theme.border,
    'media-caption': original ? '#736B80' : theme.button,
    'selection-surface': original ? '#F0E9FA' : theme.soft,
    'selection-border': original ? '#C4AFDF' : theme.buttonBorder,
    'overlay-mark': original ? '#F3EEFB' : theme.soft,
    'overlay-border': original ? '#ECE7F2' : theme.border,
    'overlay-input': original ? '#FCFBFE' : theme.background,
    'overlay-control-border': original ? '#C7BDD5' : theme.buttonBorder,
    'overlay-quiet': original ? '#F5F3F8' : theme.background,
    'overlay-quiet-text': original ? '#716879' : '#62657A',
    'overlay-handle': original ? '#E6E0ED' : theme.border,
    'overlay-action-border': original ? '#EBE6F1' : theme.border,
    'overlay-action-text': original ? '#4B405B' : theme.button,
    'overlay-toast-text': original ? '#574967' : theme.button,
    'overlay-dot': original ? '#A68ACB' : theme.control,
    'focus-surface': original ? '#EFEBFF' : theme.soft,
    'focus-border': original ? '#D4C9FC' : theme.border,
    'action-hover': original ? '#F5F0FC' : theme.soft,
    'action-hover-border': original ? '#D5C7E8' : theme.buttonBorder,
    'feedback-border': original ? '#E9E2F1' : theme.border,
    'feedback-success': original ? '#8060AC' : theme.strong,
    'time-handle': original ? '#DDD6E9' : theme.border,
    'time-pressed': original ? '#F5F1FB' : theme.soft,
    'media-loading': original ? '#C9B7E0' : theme.control,
    'upload-border': original ? '#C9B9DF' : theme.buttonBorder,
    'background-rgb': rgb(theme.background),
  };
  if (theme.category === 'cartoon') {
    if (theme.id === 'peach-soda') {
      Object.assign(colors, {
        text: '#5A3A44', 'text-secondary': '#8A6570', 'text-tertiary': '#A88A93',
        surface: '#FFFFFF', border: '#F5C4CE', 'control-border': '#C45C78',
        'button-surface': '#FFB7C5', 'button-pressed': '#F5A8B8',
        'accent-soft': '#E8F8F4', disabled: '#F0E4E8',
        'popup-mask': 'rgba(90,58,68,.28)', 'cartoon-ink': '#A34462',
        'cartoon-coral': '#FFB7C5', 'cartoon-blue': '#A8D8EA',
        'cartoon-sage': '#7DD3C0', 'cartoon-butter': '#FFB7C5',
        'theme-outline-width': '2rpx', 'theme-outline': '#F5C4CE',
        'theme-paper': '#FFF5F7', 'theme-action-shadow': '0 4rpx 0 #F5C4CE',
        'overlay-border': '#F5C4CE', 'overlay-action-border': '#F5C4CE',
        'media-border': '#F5C4CE', 'selection-border': '#C45C78',
        'overlay-quiet-text': '#8A6570',
      });
    } else {
      Object.assign(colors, {
        text: '#29251F', 'text-secondary': '#655B4D', 'text-tertiary': '#766B5C',
        surface: '#FFFFFF', border: '#D9C89D', 'control-border': '#75603C',
        'button-surface': '#F5D985', 'button-pressed': '#EDD078',
        'accent-soft': '#F0F5E9', disabled: '#E9E2D2',
        'popup-mask': 'rgba(41,37,31,.32)', 'cartoon-ink': '#29251F',
        'cartoon-coral': '#E99483', 'cartoon-blue': '#B8CDE1',
        'cartoon-sage': '#B8CCA0', 'cartoon-butter': '#F5D985',
        'theme-outline-width': '2rpx', 'theme-outline': '#29251F',
        'theme-paper': '#FFFBEB', 'theme-action-shadow': '0 4rpx 0 #D9C89D',
        'overlay-border': '#29251F', 'overlay-action-border': '#D9C89D',
        'media-border': '#D9C89D', 'selection-border': '#75603C',
        'overlay-quiet-text': '#655B4D',
      });
    }
  }
  return Object.entries(colors).map(([key, value]) => `--color-${key}:${value}`).join(';') + ';';
}
