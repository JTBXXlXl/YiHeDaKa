import { appStore } from './stores/app';
import { authStore } from './stores/auth';
import { restoreSession } from './services/auth';
import { bindRuntimeErrorListeners } from './utils/runtime-errors';
import { env } from './config/env';

/**
 * TEMP 2026-11-19：暂时关闭定位打卡/签到相关能力（代码保留，便于恢复）。
 *
 * app.json 不支持注释，已移出下列配置；恢复时贴回 app.json：
 *   "pages" 中："pages/location-lab/index"（建议放在 upload-lab 后）
 *   "permission.scope.userLocation": { "desc": "用于打卡时记录位置凭证，仅在你主动选择位置时使用" }
 *   "requiredPrivateInfos": ["getLocation", "chooseLocation"]
 *
 * 页面侧：checkin-submit / checkin-edit / makeup-submit / checkin-detail / checkin-versions / location-lab
 * 已注释 location-picker 与位置展示；TS 强制 locationEnabled=false。
 */

App<IAppOption>({
  globalData: {
    bootstrapped: false,
  },

  onLaunch() {
    // M8-FE-01：运行时错误计数（供灰度观测）
    // 隐私授权使用微信官方弹窗，在用户触发时展示。
    bindRuntimeErrorListeners();

    // develop→本机；trial/release→服务器（见 config/env.ts）
    if (env.enableDebugLog) {
      // eslint-disable-next-line no-console
      console.info('[boot] api', env.name, env.apiBaseUrl);
    }

    authStore.restore();
    void restoreSession();

    wx.getNetworkType({
      success: ({ networkType }) => {
        appStore.setNetworkStatus(networkType !== 'none');
      },
    });

    wx.onNetworkStatusChange(({ isConnected }) => {
      appStore.setNetworkStatus(isConnected);
    });

    this.globalData.bootstrapped = true;
    appStore.finishBootstrap();
  },
});

