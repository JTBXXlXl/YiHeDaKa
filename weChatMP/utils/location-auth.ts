import { AppError } from '../services/http';

export type LocationAuthResult = 'granted' | 'denied' | 'unavailable';

function promptOpenSetting(): Promise<LocationAuthResult> {
  return new Promise((resolve) => {
    wx.showModal({
      title: '需要位置权限',
      content: '请在设置中开启位置权限后重试。拒绝后，不要求位置的活动仍可继续。',
      confirmText: '去设置',
      cancelText: '暂不',
      success: (modal) => {
        if (!modal.confirm) {
          resolve('denied');
          return;
        }
        wx.openSetting({
          success: (opened) => {
            resolve(opened.authSetting['scope.userLocation'] ? 'granted' : 'denied');
          },
          fail: () => resolve('unavailable'),
        });
      },
      fail: () => resolve('unavailable'),
    });
  });
}

/** Must be triggered by a user tap. Never call location APIs before this resolves granted. */
export function ensureUserLocationAuth(): Promise<LocationAuthResult> {
  return new Promise((resolve) => {
    wx.getSetting({
      success: (setting) => {
        const auth = setting.authSetting['scope.userLocation'];
        if (auth === true) {
          resolve('granted');
          return;
        }
        if (auth === false) {
          void promptOpenSetting().then(resolve);
          return;
        }
        wx.authorize({
          scope: 'scope.userLocation',
          success: () => resolve('granted'),
          fail: () => {
            void promptOpenSetting().then(resolve);
          },
        });
      },
      fail: () => resolve('unavailable'),
    });
  });
}

export function classifyLocationError(error: unknown): { code: string; message: string } {
  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : String((error as { errMsg?: string })?.errMsg || '');
  const msg = raw.toLowerCase();
  if (/auth deny|authorize|permission|scope\.userlocation|deny|拒绝|未授权/.test(msg)) {
    return { code: 'LOCATION_AUTH_DENIED', message: '位置权限被拒绝，可前往设置开启' };
  }
  if (/cancel|取消/.test(msg)) {
    return { code: 'LOCATION_CANCELED', message: '已取消选择位置' };
  }
  if (/timeout|超时/.test(msg)) {
    return { code: 'LOCATION_TIMEOUT', message: '定位超时，请重试或改用地图选点' };
  }
  return { code: 'LOCATION_FAILED', message: '获取位置失败，请重试' };
}

export function asLocationAppError(error: unknown): AppError {
  const classified = classifyLocationError(error);
  return new AppError(classified.message, classified.code);
}
