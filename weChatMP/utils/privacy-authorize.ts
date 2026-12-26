import { showToast } from './ui-overlay';
/** 使用微信官方隐私弹窗，不注册自定义授权监听。 */
export function requirePrivacyAuthorize(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof wx.requirePrivacyAuthorize !== 'function') {
      showToast({ title: '请升级微信后重试', icon: 'none' });
      resolve(false);
      return;
    }
    try {
      wx.requirePrivacyAuthorize({
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    } catch {
      resolve(false);
    }
  });
}
