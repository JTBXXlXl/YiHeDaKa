import { showModal, showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';
import { logoutImmediately } from '../../services/auth';
import { logger } from '../../utils/logger';
import {
  clearPlatformRolesCache,
  hasAnyPlatformRole,
  loadPlatformRoles,
  platformCopy,
} from '../../services/platform';
import { isRealAvatarSrc, resolveUserAvatarSrc } from '../../services/profile-media';
import { userProfileService } from '../../services/user-profile';
import { fileService } from '../../services/files';
import { clearPendingAvatar, getPendingAvatar, getPendingAvatarFileId } from '../../services/pending-avatar';
import { harvestSubscribeQuota, reminderService } from '../../services/reminders';
import { newIdempotencyKey } from '../../utils/idempotency';
import { AppError } from '../../services/http';

function mapSubscribeTestError(error: unknown): string {
  if (!(error instanceof AppError)) return '测试推送失败，请稍后重试';
  if (error.code === 'RESOURCE_NOT_FOUND' || error.code === '404' || error.code === 404) {
    return '测试推送接口未部署到当前服务器，请先更新并重启后端';
  }
  if (error.code === 'VALIDATION_FAILED') return error.message || '暂无可用订阅次数，请先允许授权';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '测试推送失败，请稍后重试';
}

function readWindowMetrics() {
  try {
    if (typeof wx.getWindowInfo === 'function') return wx.getWindowInfo();
  } catch {
    // fall through
  }
  return wx.getSystemInfoSync();
}

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '合';
}

Page({
  avatarSeq: 0,
  data: {
    isAuthenticated: false,
    nickname: '未登录用户',
    avatarUrl: '',
    avatarPending: false,
    avatarInitial: '未',
    identityCaption: '登录后，把日子轻轻安放',
    statusBarHeight: 20,
    navBarHeight: 44,
    navHeight: 64,
    menuItems: [
      { key: 'account', title: '账号与安全', icon: 'shield' },
      { key: 'reminders', title: '打卡与消息提醒', icon: 'bell' },
      { key: 'themes', title: '切换主题', icon: '' },
      { key: 'privacy', title: '隐私与协议', icon: 'lock' },
      { key: 'help', title: '帮助', icon: 'help' },
    ],
    showPlatformOps: false,
    platformOpsTitle: platformCopy.entryTitle as string,
    subscribeTesting: false,
    subscribeTestHint: '',
  },

  onLoad() {
    this.setupNavLayout();
  },

  setupNavLayout() {
    const windowInfo = readWindowMetrics();
    const statusBarHeight = Number(windowInfo.statusBarHeight || 20);
    let navBarHeight = 44;

    try {
      const menu = wx.getMenuButtonBoundingClientRect();
      if (menu && menu.height) {
        navBarHeight = (menu.top - statusBarHeight) * 2 + menu.height;
      }
    } catch {
      // keep defaults
    }

    this.setData({
      statusBarHeight,
      navBarHeight,
      navHeight: statusBarHeight + navBarHeight,
    });
  },

  onShow() {
    if (typeof this.getTabBar === 'function') {
      this.getTabBar()?.setSelected?.(1);
    }
    const { isAuthenticated, user } = authStore.getState();
    const nickname = user?.nickname || (isAuthenticated ? '易合打卡用户' : '未登录用户');
    const bio = (user?.bio || '').trim();
    const avatarSeq = ++this.avatarSeq;
    const pendingAvatar = isAuthenticated ? getPendingAvatar(user?.id || '') : '';
    this.setData({
      isAuthenticated,
      nickname,
      avatarUrl: pendingAvatar,
      avatarPending: Boolean(pendingAvatar),
      avatarInitial: isAuthenticated ? nameInitial(nickname) : '未',
      identityCaption: isAuthenticated
        ? bio || '易合打卡里，你的专属角落'
        : '登录后，把日子轻轻安放',
      showPlatformOps: false,
    });
    if (!isAuthenticated) {
      clearPlatformRolesCache();
      return;
    }
    void this.refreshPlatformEntry();
    // 本地缓存里的头像短链会过期；每次进入重新拉资料再下载到本地临时路径
    void (async () => {
      let remoteAvatar = user?.avatarUrl || '';
      try {
        const profile = await userProfileService.get();
        if (avatarSeq !== this.avatarSeq) return;
        const nextName = profile.nickname || nickname;
        const nextBio = (profile.bio || '').trim();
        remoteAvatar = profile.avatarUrl || '';
        if (remoteAvatar) {
          clearPendingAvatar(profile.id);
          this.setData({ avatarPending: false });
        }
        this.setData({
          nickname: nextName,
          avatarInitial: nameInitial(nextName),
          identityCaption: nextBio || '易合打卡里，你的专属角落',
        });
      } catch {
        // 沿用本地会话资料
      }
      if (avatarSeq !== this.avatarSeq) return;
      if (!remoteAvatar) {
        const fileId = getPendingAvatarFileId(user?.id || '');
        if (fileId) {
          try {
            const file = await fileService.metadata(fileId);
            if (avatarSeq !== this.avatarSeq) return;
            if (file.auditStatus === 'REJECTED') {
              clearPendingAvatar(user?.id || '');
              this.setData({ avatarUrl: '', avatarPending: false });
            }
          } catch {
            // Keep the local preview until the next refresh.
          }
        }
        return;
      }
      const src = await resolveUserAvatarSrc(remoteAvatar);
      if (avatarSeq !== this.avatarSeq) return;
      this.setData({ avatarUrl: isRealAvatarSrc(src) ? src : '' });
    })();
  },

  async refreshPlatformEntry() {
    try {
      const roles = await loadPlatformRoles(true);
      this.setData({ showPlatformOps: hasAnyPlatformRole(roles) });
    } catch {
      this.setData({ showPlatformOps: false });
    }
  },

  goToLogin() {
    wx.navigateTo({ url: ROUTES.login });
  },

  openProfileEdit() {
    if (!this.data.isAuthenticated) return;
    wx.navigateTo({ url: ROUTES.profileEdit });
  },

  handleMenu(event: WechatMiniprogram.TouchEvent) {
    const { key } = event.currentTarget.dataset as { key: string };
    if (key === 'themes') {
      wx.navigateTo({ url: ROUTES.themes });
      return;
    }
    if (key === 'account') {
      if (!this.data.isAuthenticated) { this.goToLogin(); return; }
      wx.navigateTo({ url: ROUTES.account });
      return;
    }
    if (key === 'reminders') {
      if (!this.data.isAuthenticated) { this.goToLogin(); return; }
      wx.navigateTo({ url: ROUTES.notifications });
      return;
    }
    if (key === 'help') {
      wx.navigateTo({ url: ROUTES.help });
      return;
    }
    if (key === 'privacy') {
      wx.navigateTo({ url: ROUTES.legal });
      return;
    }
    if (key === 'platform') {
      wx.navigateTo({ url: ROUTES.platformOps });
      return;
    }
    showToast({ title: `${key} 功能将在对应里程碑接入`, icon: 'none' });
  },

  openPlatformOps() {
    wx.navigateTo({ url: ROUTES.platformOps });
  },

  async onTestSubscribeSend() {
    if (!this.data.isAuthenticated || this.data.subscribeTesting) return;
    this.setData({ subscribeTesting: true, subscribeTestHint: '' });
    try {
      // 必须在同一点击手势内拉起订阅弹窗，再请求后端发送
      await harvestSubscribeQuota();
      const key = await newIdempotencyKey('sub-test');
      const result = await reminderService.testSend(key);
      if (result.status === 'SENT') {
        const hint = `发送成功，剩余额度 ${result.availableCount}`;
        this.setData({ subscribeTestHint: hint });
        showToast({ title: '发送成功', icon: 'success' });
        return;
      }
      const hint = `未送达：${result.code || result.status}（余量 ${result.availableCount}）`;
      this.setData({ subscribeTestHint: hint });
      showToast({ title: hint, icon: 'none', duration: 3000 });
    } catch (error) {
      const message = mapSubscribeTestError(error);
      this.setData({ subscribeTestHint: message });
      showToast({ title: message, icon: 'none', duration: 3000 });
    } finally {
      this.setData({ subscribeTesting: false });
    }
  },

  handleLogout() {
    showModal({
      title: '退出登录',
      content: '确认退出当前账号？',
      confirmColor: '#B42318',
      success: ({ confirm }) => {
        if (!confirm) return;
        void logoutImmediately().then(
          () => { logger.debug('server logout completed'); },
          (error) => {
            logger.error('server logout failed after local session cleared', {
              code: error?.code || 'UNKNOWN',
              requestId: error?.requestId || '',
            });
          },
        );
        clearPlatformRolesCache();
        wx.switchTab({ url: ROUTES.circles });
      },
    });
  },
});
