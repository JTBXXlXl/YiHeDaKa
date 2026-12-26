import { authStore, CurrentUser } from '../stores/auth';
import { AppError, assertCurrentSession, request } from './http';
import { DEFAULT_THEME, findTheme } from '../constants/themes';
import { setTheme } from '../utils/theme';

export const PENDING_GUEST_THEME_KEY = 'easyhe_pending_guest_theme';
interface PendingGuestTheme { themeId: string; userId?: string; }
let saveRevision = 0;

function pendingGuestTheme(): PendingGuestTheme | undefined {
  try {
    const value = wx.getStorageSync(PENDING_GUEST_THEME_KEY) as PendingGuestTheme | undefined;
    if (value && findTheme(value.themeId) && (value.userId === undefined || typeof value.userId === 'string')) return value;
  } catch { /* Unavailable local storage must not prevent account login. */ }
  return undefined;
}

function clearPendingTheme(userId: string): void {
  const pending = pendingGuestTheme();
  if (pending && (!pending.userId || pending.userId === userId)) {
    try { wx.removeStorageSync(PENDING_GUEST_THEME_KEY); } catch { /* A later restore can retry the same preference. */ }
  }
}

/** Only an explicit guest selection becomes a login preference; defaults never do. */
function saveGuestTheme(themeId: string): boolean {
  let previous: unknown;
  try {
    previous = wx.getStorageSync(PENDING_GUEST_THEME_KEY);
    wx.setStorageSync(PENDING_GUEST_THEME_KEY, { themeId });
  } catch { return false; }
  if (setTheme(themeId)) return true;
  try {
    if (previous) wx.setStorageSync(PENDING_GUEST_THEME_KEY, previous);
    else wx.removeStorageSync(PENDING_GUEST_THEME_KEY);
  } catch { /* Local persistence is already unavailable. */ }
  return false;
}

/** Guests retain explicit intent until it is synchronized to the account they log into. */
export async function saveTheme(themeId: string): Promise<boolean> {
  if (!findTheme(themeId)) throw new AppError('主题无效', 'VALIDATION_FAILED');
  const revision = ++saveRevision;
  const version = authStore.getSessionVersion();
  if (!authStore.getState().isAuthenticated) return saveGuestTheme(themeId);
  if (authStore.getState().isAuthenticated) {
    const result = await request<{ themeId: string }, { themeId: string }>({
      path: '/me/theme', method: 'PUT', data: { themeId }, showErrorToast: false,
    });
    assertCurrentSession(version);
    if (revision !== saveRevision) return false;
    if (result.themeId !== themeId) throw new AppError('主题保存结果不一致，请重试', 'UNKNOWN');
    const user = authStore.getState().user;
    if (!user) throw new AppError('登录状态已失效', 'SESSION_INVALID');
    // Theme has already been committed remotely. Local persistence failure is reported separately.
    try { authStore.updateUser(version, { ...user, themeId }); }
    catch { assertCurrentSession(version); }
    clearPendingTheme(user.id);
  }
  assertCurrentSession(version);
  return setTheme(themeId);
}

/** A failed transfer belongs only to its original account, including across restarts. */
export function pendingAccountTheme(userId?: string): string | undefined {
  const pending = pendingGuestTheme();
  return userId && pending?.userId === userId ? pending.themeId : undefined;
}

export async function applySessionTheme(user: CurrentUser, claimGuestChoice = false): Promise<void> {
  const version = authStore.getSessionVersion();
  const pending = pendingGuestTheme();
  if (!pending || (pending.userId ? pending.userId !== user.id : !claimGuestChoice)) {
    applyAccountTheme(user.themeId);
    return;
  }
  if (!pending.userId) {
    // Bind before the write: a failed or delayed sync must never affect another account.
    try { wx.setStorageSync(PENDING_GUEST_THEME_KEY, { ...pending, userId: user.id }); }
    catch {
      try { wx.removeStorageSync(PENDING_GUEST_THEME_KEY); } catch { /* Storage unavailable. */ }
      applyAccountTheme(user.themeId);
      return;
    }
  }
  const preferredUser = { ...user, themeId: pending.themeId };
  try { authStore.updateUser(version, preferredUser); }
  catch { assertCurrentSession(version); authStore.updateUser(version, preferredUser, { persist: false }); }
  setTheme(pending.themeId);
  try { await saveTheme(pending.themeId); }
  catch {
    // Theme synchronization is optional to authentication. Keep the bound intent for retry.
    assertCurrentSession(version);
  }
}

export function applyAccountTheme(themeId?: string): boolean {
  return setTheme(findTheme(themeId)?.id || DEFAULT_THEME.id);
}
