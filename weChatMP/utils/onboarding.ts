import { ROUTES } from '../constants/routes';
import { helpService, shouldShowOnboarding } from '../services/help';
import { authStore } from '../stores/auth';

let promptedThisSession = false;

/** 登录后每会话最多自动弹出一次；失败静默，不阻断主路径 */
export async function maybeOpenOnboardingGuide(): Promise<void> {
  if (promptedThisSession) return;
  if (!authStore.getState().isAuthenticated) return;
  promptedThisSession = true;
  try {
    const state = await helpService.getGuide();
    if (!shouldShowOnboarding(state)) return;
    wx.navigateTo({ url: ROUTES.onboardingGuide });
  } catch {
    // ignore：引导失败不影响主页
  }
}

export function resetOnboardingPromptSession(): void {
  promptedThisSession = false;
}
