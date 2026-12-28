/** Installation-scoped: logging out must not reset a completed visitor tour. */
export const TOUR_STORAGE_KEY = 'easyhe_visitor_tour_v1';
export type TourStatus = 'ACTIVE' | 'COMPLETED' | 'DISMISSED';
export interface TourState { status: TourStatus; step: number; }
export const TOUR_STEPS = [
  { page: 'circles', selector: '#tour-search', title: '先发现感兴趣的圈子',
    body: '点击高亮的搜索图标，看看有哪些公开圈子。浏览时无需登录。', action: '打开圈子搜索' },
  { page: 'search', selector: '#tour-first-group', title: '打开圈子，了解伙伴们',
    body: '点这张卡片，看看圈子简介和公开动态。想找指定圈子，也可以稍后回来按圈名搜索。', action: '查看圈子详情' },
  { page: 'detail', selector: '#tour-leaderboard', title: '看看大家的坚持',
    body: '点「排行」查看伙伴的打卡情况。接下来可以加入圈子、添加计划、创建活动和打卡。', action: '查看圈子排行' },
] as const;

export const TOUR_TOTAL = TOUR_STEPS.length + 4;
export const TOUR_PRACTICE_URL = '/pages/onboarding-guide/index?practice=1&visitor=1';

let memory: TourState | undefined;
const listeners = new Set<() => void>();
export function readTour(): TourState | undefined {
  if (memory) return memory;
  try {
    const stored = wx.getStorageSync(TOUR_STORAGE_KEY) as TourState | undefined;
    if (stored && ['ACTIVE', 'COMPLETED', 'DISMISSED'].includes(stored.status) &&
      Number.isInteger(stored.step) && stored.step >= 0 && stored.step <= TOUR_STEPS.length) memory = stored;
  } catch { /* Device storage must not block browsing. */ }
  return memory;
}
function save(state: TourState): void {
  memory = state;
  try { wx.setStorageSync(TOUR_STORAGE_KEY, state); } catch { /* Remember for this session. */ }
  listeners.forEach((listener) => listener());
}
export function startVisitorTour(isAuthenticated: boolean): void {
  const state = readTour();
  if (!state && !isAuthenticated) save({ status: 'ACTIVE', step: 0 });
  // Native back navigation returns to a usable entry instead of stranding the tour.
  else if (state?.status === 'ACTIVE') save({ status: 'ACTIVE', step: 0 });
}
export function advanceTour(expectedStep: number): void {
  const state = readTour();
  if (state?.status !== 'ACTIVE' || state.step !== expectedStep) return;
  const step = expectedStep + 1;
  if (step <= TOUR_STEPS.length) save({ status: 'ACTIVE', step });
}
export function returnToTourStep(step: number): void {
  const state = readTour();
  if (state?.status === 'ACTIVE' && state.step > step) save({ status: 'ACTIVE', step });
}
export function navigateTour(url: string, step: number, onFail: () => void): void {
  wx.navigateTo({ url, success: () => advanceTour(step), fail: () => {
    onFail();
    wx.showToast({ title: '页面未能打开，请再试一次', icon: 'none' });
  } });
}
export function finishTour(status: 'COMPLETED' | 'DISMISSED'): void {
  if (readTour()?.status !== 'ACTIVE') return;
  save({ status, step: readTour()!.step });
}
export function subscribeTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export interface TourRect { left: number; top: number; width: number; height: number; }
export function tourLayout(rect: TourRect, width: number, height: number, cardHeight = 220) {
  const padX = Math.max(6, (44 - rect.width) / 2);
  const padY = Math.max(6, (44 - rect.height) / 2);
  const left = Math.max(8, rect.left - padX);
  const top = Math.max(8, rect.top - padY);
  const right = Math.min(width - 8, rect.left + rect.width + padX);
  const bottom = Math.min(height - 8, rect.top + rect.height + padY);
  const cardWidth = Math.min(328, width - 32);
  const cardLeft = Math.max(16, Math.min(width - cardWidth - 16, left + (right - left) / 2 - cardWidth / 2));
  const below = height - bottom >= cardHeight + 36;
  const cardTop = below ? bottom + 20 : Math.max(16, top - cardHeight - 20);
  return { left, top, width: right - left, height: bottom - top, cardLeft, cardTop, cardWidth, below,
    arrowLeft: Math.max(24, Math.min(cardWidth - 24, left + (right - left) / 2 - cardLeft)) };
}
/** Clears installation tour memory + storage so a fresh guest tour can start again. */
export function clearVisitorTour(): void {
  memory = undefined;
  try { wx.removeStorageSync(TOUR_STORAGE_KEY); } catch { /* Ignore storage failures. */ }
  listeners.forEach((listener) => listener());
}

/** Compatibility for auth callers: completion survives login/logout. */
export function resetOnboardingPromptSession(): void { /* No automatic text-guide popup. */ }
