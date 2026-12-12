import { authStore } from '../../stores/auth';
import { phoneService, PhoneBinding } from '../../services/phone';
import { AppError } from '../../services/http';
import { ROUTES } from '../../constants/routes';
import {
  accountDeletionCopy,
  accountDeletionService,
  blockerLabel,
  mapAccountDeletionError,
} from '../../services/account-deletion';
import { clearPlatformRolesCache } from '../../services/platform';

function messageFor(error: unknown): string {
  if (!(error instanceof AppError)) return '操作未完成，请检查网络后重试';
  const messages: Record<string, string> = {
    PHONE_ALREADY_BOUND: '当前账号已有绑定，请使用换绑',
    PHONE_BOUND_TO_ANOTHER_ACCOUNT: '该手机号已绑定其他账号',
    PHONE_UNBIND_BLOCKED: '当前身份或活动要求保留手机号，暂不可解绑',
    WECHAT_PHONE_CODE_INVALID: '授权已过期，请重新点击获取手机号',
    WECHAT_PHONE_UNAVAILABLE: '微信手机号服务暂不可用，请稍后重试',
    SESSION_INVALID: '登录已过期，请重新登录',
  };
  return messages[String(error.code)] || error.message;
}

function noticeKindOf(text: string): 'ok' | 'error' {
  if (!text) return 'ok';
  if (
    text.indexOf('失败') >= 0 ||
    text.indexOf('请') === 0 ||
    text.indexOf('未') === 0 ||
    text.indexOf('不可') >= 0 ||
    text.indexOf('无法') >= 0 ||
    text.indexOf('过期') >= 0 ||
    text.indexOf('已绑定其他') >= 0
  ) {
    return 'error';
  }
  return 'ok';
}

function formatBoundAt(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

Page({
  deletionConfirmOpen: false,
  data: {
    loading: true,
    busy: false,
    error: '',
    notice: '',
    noticeKind: 'ok' as 'ok' | 'error',
    showSettings: false,
    bound: false,
    phoneText: '未绑定',
    boundAt: '',
    boundAtLabel: '',
    statusText: '未知',
    statusTone: 'status-pill--warn',
    deletionHint: accountDeletionCopy.entryHint,
    deletionLoading: false,
    deletionBusy: false,
    canDelete: false,
    deletionBlockers: [] as string[],
    deletionNotice: '',
  },

  onLoad() {
  },

  onShow() {
    // storage 有会话但内存态未同步时（如自动化注入 / 热重载），先 restore 再判定。
    authStore.restore();
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    const active = authStore.getState().user?.status === 'ACTIVE';
    this.setData({
      statusText: active ? '正常' : '受限',
      statusTone: active ? 'status-pill--ok' : 'status-pill--warn',
    });
    void this.load();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    void this.loadDeletionPreflight();
    try {
      this.applyBinding(await phoneService.get());
    } catch (error) {
      this.setData({ error: messageFor(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadDeletionPreflight() {
    this.setData({ deletionLoading: true, deletionNotice: '' });
    try {
      const preflight = await accountDeletionService.preflight();
      const blockers = (preflight.blockers || []).map(blockerLabel);
      this.setData({
        canDelete: Boolean(preflight.canDelete) && blockers.length === 0,
        deletionBlockers: blockers,
        deletionNotice: '',
      });
    } catch (error) {
      this.setData({
        canDelete: false,
        deletionBlockers: [],
        deletionNotice: mapAccountDeletionError(error),
      });
    } finally {
      this.setData({ deletionLoading: false });
    }
  },

  confirmDeleteAccount() {
    if (this.deletionConfirmOpen || this.data.busy || this.data.deletionBusy || this.data.deletionLoading || !this.data.canDelete) return;
    this.deletionConfirmOpen = true;
    wx.showModal({
      title: accountDeletionCopy.confirmTitle,
      content: accountDeletionCopy.confirmBody,
      confirmText: accountDeletionCopy.confirmButton,
      confirmColor: '#B42318',
      success: ({ confirm }) => {
        if (confirm) void this.runDeleteAccount();
      },
      complete: () => { this.deletionConfirmOpen = false; },
    });
  },

  async runDeleteAccount() {
    if (this.data.deletionBusy) return;
    this.setData({ deletionBusy: true, deletionNotice: '' });
    try {
      await accountDeletionService.delete();
      clearPlatformRolesCache();
      authStore.clearSession();
      wx.showToast({ title: accountDeletionCopy.successToast, icon: 'none' });
      wx.switchTab({ url: ROUTES.circles });
    } catch (error) {
      const notice = mapAccountDeletionError(error);
      this.setData({ deletionNotice: notice, canDelete: false });
      await this.loadDeletionPreflight();
      if (!this.data.deletionNotice) this.setData({ deletionNotice: notice });
    } finally {
      this.setData({ deletionBusy: false });
    }
  },

  applyBinding(binding: PhoneBinding) {
    this.setData({
      bound: binding.bound,
      phoneText: binding.maskedPhone || '未绑定',
      boundAt: binding.boundAt || '',
      boundAtLabel: formatBoundAt(binding.boundAt || ''),
      notice: '',
      noticeKind: 'ok',
      showSettings: false,
    });
  },

  async bindPhone(event: { detail: { code?: string; errMsg?: string } }) {
    await this.submitPhone(event, 'bind');
  },

  async replacePhone(event: { detail: { code?: string; errMsg?: string } }) {
    await this.submitPhone(event, 'replace');
  },

  async submitPhone(event: { detail: { code?: string; errMsg?: string } }, action: 'bind' | 'replace') {
    if (this.data.busy) return;
    const code = event.detail.code;
    if (!code) {
      const notice = '未获得手机号授权。你可以继续使用普通打卡；若系统禁用了微信权限，可前往设置后重试。';
      this.setData({ notice, noticeKind: noticeKindOf(notice), showSettings: true });
      return;
    }
    this.setData({ busy: true, notice: '', noticeKind: 'ok' });
    try {
      this.applyBinding(await phoneService[action](code));
      const notice = action === 'bind' ? '手机号已绑定' : '手机号已换绑';
      this.setData({ notice, noticeKind: 'ok' });
    } catch (error) {
      const notice = messageFor(error);
      this.setData({ notice, noticeKind: noticeKindOf(notice) });
    } finally {
      this.setData({ busy: false });
    }
  },

  openSettings() {
    wx.openSetting({
      fail: () => {
        const notice = '无法打开设置，请在系统设置中检查微信权限后重试。';
        this.setData({ notice, noticeKind: noticeKindOf(notice) });
      },
    });
  },

  confirmUnbind() {
    if (this.data.busy) return;
    wx.showModal({
      title: '解绑手机号',
      content: '解绑后，需要手机号的功能可能无法使用。确认解绑？',
      success: ({ confirm }) => {
        if (confirm) void this.unbind();
      },
    });
  },

  async unbind() {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '', noticeKind: 'ok' });
    try {
      this.applyBinding(await phoneService.unbind());
      this.setData({ notice: '手机号已解绑', noticeKind: 'ok' });
    } catch (error) {
      const notice = messageFor(error);
      this.setData({ notice, noticeKind: noticeKindOf(notice) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
