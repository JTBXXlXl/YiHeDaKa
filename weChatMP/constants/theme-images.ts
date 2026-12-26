import { DEFAULT_THEME, findTheme } from './themes';

export type ThemeImageKind = 'cover' | 'avatar' | 'image' | 'book';

/** Legacy presentation sentinels are not real uploaded media. */
export function displayImageSource(src: unknown, kind: string): string {
  if (typeof src !== 'string') return '';
  if (kind === 'cover' && src === '/assets/icons/group.svg') return '';
  if (kind === 'avatar' && src.startsWith('/assets/icons/user')) return '';
  return src;
}

/** Presentation assets only: these paths must never be persisted as user media. */
export function themeImages(themeId: unknown) {
  const theme = findTheme(themeId) || DEFAULT_THEME;
  const base = `/assets/theme-placeholders/${theme.id}`;
  const illustrated = theme.category === 'cartoon';
  return {
    cover: `${base}/cover.${illustrated ? 'jpg' : 'svg'}`,
    avatar: `${base}/avatar.${illustrated ? 'jpg' : 'svg'}`,
    image: `${base}/image.${illustrated ? 'jpg' : 'svg'}`,
    book: `${base}/book.svg`,
  };
}
