import {
  downloadSigninQrAsset,
  mapSigninError,
  progressLabel,
  formatCountdown,
  msUntilQrRefresh,
  signinService,
  SigninMember,
  SigninMemberFilter,
  SigninProgress,
} from '../../services/signin';
import { drawQrToCanvas } from '../../utils/qrcode-draw';
import { createSigninProgressWatcher } from '../../utils/signin-progress';

interface MemberView extends SigninMember {
  sourceText: string;
}

function sourceText(source: SigninMember['source']): string {
  if (source === 'ONE_TAP') return ' · 一键';
  if (source === 'QR') return ' · 扫码';
  return '';
}

Page({
  sessionId: '',
  activityId: '',
  qrTimer: null as ReturnType<typeof setTimeout> | null,
  countdownTimer: null as ReturnType<typeof setInterval> | null,
  watcher: null as ReturnType<typeof createSigninProgressWatcher> | null,
  currentToken: '',
  expiresAt: '',

  data: {
    loading: true,
    error: '',
    notice: '',
    busy: false,
    sessionTitle: '',
    sessionClosed: false,
    rotationSeconds: 45,
    countdownText: '',
    qrError: '',
    miniCodePath: '',
    useCanvasFallback: false,
    progressText: '加载中…',
    progressSourceText: '轮询',
    progressUpdatedAt: '',
    progressError: '',
    memberFilter: 'ALL' as SigninMemberFilter,
    members: [] as MemberView[],
    membersLoading: false,
    membersHasMore: false,
    membersPage: 1,
  },

  onLoad(options: { sessionId?: string; activityId?: string; title?: string }) {
    this.sessionId = options.sessionId || '';
    this.activityId = options.activityId || '';
    this.setData({
      sessionTitle: options.title ? decodeURIComponent(options.title) : '签到场次',
    });
    if (!this.sessionId) {
      this.setData({ loading: false, error: '缺少场次 ID' });
      return;
    }
    void this.bootstrap();
  },

  onUnload() {
    this.clearQrTimers();
    this.watcher?.stop();
    this.watcher = null;
    this.currentToken = '';
  },

  onHide() {
    this.clearQrTimers();
  },

  onShow() {
    if (this.sessionId && !this.data.sessionClosed && !this.data.loading) {
      void this.refreshQr();
      this.watcher?.refreshNow();
    }
  },

  reload() {
    void this.bootstrap();
  },

  clearQrTimers() {
    if (this.qrTimer) {
      clearTimeout(this.qrTimer);
      this.qrTimer = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  },

  async bootstrap() {
    this.setData({ loading: true, error: '', notice: '' });
    try {
      await Promise.all([this.refreshQr(), this.loadMembers(true)]);
      this.startProgressWatcher();
    } catch (error) {
      this.setData({ error: mapSigninError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  startProgressWatcher() {
    this.watcher?.stop();
    this.watcher = createSigninProgressWatcher(
      this.sessionId,
      (progress, source) => this.applyProgress(progress, source),
      (message) => this.setData({ progressError: message }),
    );
  },

  applyProgress(progress: SigninProgress, source: 'poll' | 'ws') {
    const closed = progress.status === 'CLOSED';
    this.setData({
      progressText: progressLabel(progress),
      progressSourceText: source === 'ws' ? '实时推送' : 'HTTP 轮询',
      progressUpdatedAt: progress.updatedAt ? progress.updatedAt.replace('T', ' ').slice(0, 19) : '',
      progressError: '',
      sessionClosed: closed,
    });
    if (closed) {
      this.clearQrTimers();
      this.currentToken = '';
      this.setData({ miniCodePath: '' });
    }
  },

  refreshProgress() {
    this.watcher?.refreshNow();
  },

  async refreshQr() {
    if (!this.sessionId || this.data.sessionClosed || this.data.busy) return;
    this.setData({ qrError: '' });
    try {
      const token = await signinService.issueQrToken(this.sessionId);
      this.currentToken = token.token;
      this.expiresAt = typeof token.expiresAt === 'string' ? token.expiresAt : String(token.expiresAt);
      const qrContent = token.qrContent || `easyhe.signin.v1:${token.token}`;
      let miniCodePath = '';
      let useCanvasFallback = true;
      if (token.miniCodeAssetPath) {
        try {
          miniCodePath = await downloadSigninQrAsset(token.miniCodeAssetPath);
          useCanvasFallback = false;
        } catch {
          useCanvasFallback = true;
        }
      }
      this.setData({
        rotationSeconds: token.rotationSeconds || 45,
        countdownText: formatCountdown(this.expiresAt),
        miniCodePath,
        useCanvasFallback,
      });
      if (useCanvasFallback) {
        await drawQrToCanvas('signinQr', qrContent, this, 240);
      }
      this.scheduleQrRefresh();
    } catch (error) {
      this.setData({ qrError: mapSigninError(error) });
      this.clearQrTimers();
      this.qrTimer = setTimeout(() => {
        void this.refreshQr();
      }, 5000);
    }
  },

  scheduleQrRefresh() {
    this.clearQrTimers();
    const delay = msUntilQrRefresh(this.expiresAt);
    this.qrTimer = setTimeout(() => {
      void this.refreshQr();
    }, delay || 1000);
    this.countdownTimer = setInterval(() => {
      this.setData({ countdownText: formatCountdown(this.expiresAt) });
    }, 1000);
  },

  changeFilter(event: WechatMiniprogram.TouchEvent) {
    const filter = event.currentTarget.dataset.filter as SigninMemberFilter;
    if (!filter || filter === this.data.memberFilter) return;
    this.setData({ memberFilter: filter });
    void this.loadMembers(true);
  },

  loadMoreMembers() {
    void this.loadMembers(false);
  },

  async loadMembers(reset: boolean) {
    if (!this.sessionId || this.data.membersLoading) return;
    const page = reset ? 1 : this.data.membersPage + 1;
    this.setData({ membersLoading: true });
    try {
      const result = await signinService.members(this.sessionId, page, this.data.memberFilter);
      const mapped = result.items.map((item) => ({
        ...item,
        sourceText: sourceText(item.source),
      }));
      this.setData({
        members: reset ? mapped : this.data.members.concat(mapped),
        membersPage: result.page,
        membersHasMore: result.page * result.pageSize < result.total,
      });
    } catch (error) {
      this.setData({ notice: mapSigninError(error) });
    } finally {
      this.setData({ membersLoading: false });
    }
  },

  confirmClose() {
    if (this.data.busy || this.data.sessionClosed) return;
    wx.showModal({
      title: '关闭场次',
      content: '关闭后成员不能再签到，确认关闭？',
      success: ({ confirm }) => {
        if (confirm) void this.closeSession();
      },
    });
  },

  async closeSession() {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '' });
    try {
      const closed = await signinService.close(this.sessionId);
      this.setData({
        sessionClosed: true,
        notice: `场次已于 ${String(closed.closedAt).replace('T', ' ').slice(0, 19)} 关闭`,
        miniCodePath: '',
      });
      this.clearQrTimers();
      this.currentToken = '';
      this.watcher?.refreshNow();
      void this.loadMembers(true);
    } catch (error) {
      this.setData({ notice: mapSigninError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
