import { appStore } from './stores/app';
import { authStore } from './stores/auth';
import { restoreSession } from './services/auth';
import { bindRuntimeErrorListeners } from './utils/runtime-errors';
import { env } from './config/env';
import { installAppShare } from './utils/share';
import { installAppTheme } from './utils/theme';

installAppTheme();
installAppShare();

/**
 * TEMP 2026-11-19：暂时关闭定位打卡/签到相关能力（代码保留，便于恢复）。
 *
 * app.json 不支持注释，已移出下列配置；恢复时贴回 app.json：
 *   "pages" 中："pages/location-lab/index"（建议放在 upload-lab 后）
 *   "permission.scope.userLocation": { "desc": "用于打卡时记录位置凭证，仅在你主动选择位置时使用" }
 *   "requiredPrivateInfos": ["getLocation", "chooseLocation"]
 *
 * 页面侧：checkin-submit / checkin-edit / checkin-detail / checkin-versions / location-lab
 * 已注释 location-picker 与位置展示；TS 强制 locationEnabled=false。
 */

App<IAppOption>({
  globalData: {
    bootstrapped: false,
    /** 供 automator 注入 storage 后同步内存会话（仅开发联调） */
    applyInjectedSession: null as null | (() => void),
  },

  onLaunch() {
    // M8-FE-01：运行时错误计数（供灰度观测）
    // 隐私授权使用微信官方弹窗，在用户触发时展示。
    bindRuntimeErrorListeners();

    this.globalData.applyInjectedSession = () => {
      authStore.restore();
    };

    // 仅 develop 使用本机 API；其它版本及识别异常均使用服务器（见 config/env.ts）。
    // eslint-disable-next-line no-console
    console.info('[boot] api', env.name, env.apiBaseUrl);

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

