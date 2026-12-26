import { authStore, CurrentUser } from '../stores/auth';
import { AppError, assertCurrentSession, isTerminalAuthError, request, revokeSessionWithoutRefresh } from './http';
import { resetOnboardingPromptSession } from '../utils/onboarding';
import { applyAccountTheme, applySessionTheme, pendingAccountTheme } from './themes';
import { getThemeRevision } from '../utils/theme';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  user: CurrentUser;
}

function getWeChatCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.login({
      success: ({ code }) => (code ? resolve(code) : reject(new Error('微信登录凭证为空'))),
      fail: reject,
    });
  });
}

async function loginWithCode(code: string, version: number): Promise<CurrentUser> {
  assertCurrentSession(version);
  const session = await request<LoginResponse, { code: string }>({
    path: '/auth/wechat-login',
    method: 'POST',
    data: { code },
    skipAuthRefresh: true,
    showErrorToast: false,
  });
  assertCurrentSession(version);
  authStore.setSession(session.accessToken, session.refreshToken, session.user, session.accessExpiresAt, session.refreshExpiresAt);
  const signedInVersion = authStore.getSessionVersion();
  await applySessionTheme(session.user, true);
  assertCurrentSession(signedInVersion);
  return authStore.getState().user || session.user;
}

export async function login(): Promise<CurrentUser> {
  const version = authStore.getSessionVersion();
  return loginWithCode(await getWeChatCode(), version);
}

export async function restoreSession(): Promise<CurrentUser | null> {
  authStore.restore();
  const version = authStore.getSessionVersion();
  if (!authStore.getState().isAuthenticated) return null;
  const cachedUser = authStore.getState().user;
  applyAccountTheme(pendingAccountTheme(cachedUser?.id) || cachedUser?.themeId);
  const themeRevision = getThemeRevision();
  try {
    const user = await request<CurrentUser>({ path: '/auth/me', showErrorToast: false });
    assertCurrentSession(version);
    const resolvedUser = themeRevision === getThemeRevision() ? user : { ...user, themeId: authStore.getState().user?.themeId };
    if (!authStore.updateUser(version, resolvedUser)) throw new AppError('会话身份不一致', 'SESSION_INVALID');
    // A startup read that started before a user's theme save must not revert that choice.
    if (themeRevision === getThemeRevision()) await applySessionTheme(user);
    assertCurrentSession(version);
    return authStore.getState().user || resolvedUser;
  } catch (error) {
    if (!authStore.isCurrentSession(version)) return null;
    if (!isTerminalAuthError(error)) {
      return authStore.getState().user;
    }
    authStore.clearSession();
    return null;
  }
}

export async function logout(): Promise<void> {
  const version = authStore.getSessionVersion();
  try {
    if (authStore.getState().isAuthenticated) {
      await request({ path: '/auth/logout', method: 'POST', showErrorToast: false });
    }
  } catch (error) {
    if (isTerminalAuthError(error) && !authStore.isCurrentSession(version) && !authStore.getState().isAuthenticated) {
      resetOnboardingPromptSession();
      return;
    }
    assertCurrentSession(version);
    // 暂时性故障保留凭证，允许用户重试服务端撤销。
    if (!isTerminalAuthError(error)) throw error;
  }
  assertCurrentSession(version);
  authStore.clearSession();
  resetOnboardingPromptSession();
}

/** 先发出服务端撤销请求，再立即清除本机会话；调用方仍可接收请求结果。 */
export function logoutImmediately(): Promise<void> {
  const accessToken = authStore.getState().accessToken;
  const response = accessToken
    ? revokeSessionWithoutRefresh(accessToken)
    : Promise.resolve();
  authStore.clearSession();
  resetOnboardingPromptSession();
  return response;
}

