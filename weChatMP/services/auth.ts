import { authStore, CurrentUser } from '../stores/auth';
import { isTerminalAuthError, request } from './http';
import { resetOnboardingPromptSession } from '../utils/onboarding';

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

async function loginWithCode(code: string): Promise<CurrentUser> {
  const session = await request<LoginResponse, { code: string }>({
    path: '/auth/wechat-login',
    method: 'POST',
    data: { code },
    skipAuthRefresh: true,
    showErrorToast: false,
  });
  authStore.setSession(session.accessToken, session.refreshToken, session.user, session.accessExpiresAt, session.refreshExpiresAt);
  return session.user;
}

export async function login(): Promise<CurrentUser> {
  return loginWithCode(await getWeChatCode());
}

export async function restoreSession(): Promise<CurrentUser | null> {
  authStore.restore();
  if (!authStore.getState().isAuthenticated) return null;
  try {
    const user = await request<CurrentUser>({ path: '/auth/me', showErrorToast: false });
    const state = authStore.getState();
    authStore.setSession(state.accessToken, state.refreshToken, user, state.accessExpiresAt, state.refreshExpiresAt);
    return user;
  } catch (error) {
    if (!isTerminalAuthError(error)) {
      return authStore.getState().user;
    }
    authStore.clearSession();
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    if (authStore.getState().isAuthenticated) {
      await request({ path: '/auth/logout', method: 'POST', showErrorToast: false });
    }
  } catch (error) {
    // 暂时性故障保留凭证，允许用户重试服务端撤销。
    if (!isTerminalAuthError(error)) throw error;
  }
  authStore.clearSession();
  resetOnboardingPromptSession();
}

/** 先发出服务端撤销请求，再立即清除本机会话；调用方仍可接收请求结果。 */
export function logoutImmediately(): Promise<void> {
  const accessToken = authStore.getState().accessToken;
  const response = accessToken
    ? request<void>({
        path: '/auth/logout',
        method: 'POST',
        header: { Authorization: `Bearer ${accessToken}` },
        skipAuthRefresh: true,
        showErrorToast: false,
      })
    : Promise.resolve();
  authStore.clearSession();
  resetOnboardingPromptSession();
  return response;
}

