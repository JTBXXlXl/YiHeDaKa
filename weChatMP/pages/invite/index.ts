import { showToast } from '../../utils/ui-overlay';
import { authStore } from '../../stores/auth';
import { inviteService, InviteInput, InviteSummary, parseInviteOptions, canJoinInvite, inviteStatusText } from '../../services/invites';
import { AppError } from '../../services/http';
import { harvestSubscribeQuota } from '../../services/reminders';
import { ROUTES } from '../../constants/routes';

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '邀请不存在、无权查看或仅限指定用户';
    if (error.code === 'CONFLICT') return '邀请状态已变化，请重试查看';
    if (error.code === 'FORBIDDEN') return '你暂不具备加入资格，请先加入所属圈子';
    return error.message;
  }
  return '网络异常，请稍后重试';
}

function targetTypeLabel(type?: string): string {
  return type === 'ACTIVITY' ? '活动邀请' : '圈子邀请';
}

function joinPolicyLabel(policy?: string): string {
  return policy === 'APPROVAL' ? '需审核后加入' : '可直接加入';
}

function joinButtonText(policy?: string): string {
  return policy === 'APPROVAL' ? '提交加入申请' : '加入';
}

function buildPageSubtitle(params: {
  loading: boolean;
  needsLogin: boolean;
  error: string;
  joined: boolean;
  canJoin: boolean;
  status?: string;
  targetType?: string;
}): string {
  if (params.loading) return '正在核对邀请信息…';
  if (params.needsLogin) return '登录后即可查看邀请详情。';
  if (params.error) return '邀请暂时无法打开，请稍后重试。';
  if (params.joined) return `你已成功加入，可以前往查看${params.targetType === 'ACTIVITY' ? '活动' : '圈子'}。`;
  if (params.status === 'PENDING') return '加入申请已提交，请耐心等待审核。';
  if (params.canJoin) return '确认信息后，即可加入伙伴的学习。';
  return '查看邀请状态与加入方式。';
}

function buildActionAside(params: { joined: boolean; canJoin: boolean; status?: string; policy?: string }): string {
  if (params.joined) return '欢迎加入，一起开始今天的学习。';
  if (params.status === 'PENDING') return '审核通过后，即可与伙伴一起学习。';
  if (params.canJoin && params.policy === 'APPROVAL') return '提交后请耐心等待审核结果。';
  if (params.canJoin) return '加入后即可与伙伴一起学习。';
  return '';
}

Page({
  input: null as InviteInput | null,
  data: {
    loading: true,
    needsLogin: false,
    error: '',
    notice: '',
    joining: false,
    summary: {} as InviteSummary,
    statusText: '',
    canJoin: false,
    joined: false,
    pageSubtitle: '正在核对邀请信息…',
    targetTypeLabel: '圈子邀请',
    joinPolicyLabel: '可直接加入',
    joinButtonText: '加入',
    actionAside: '',
  },
  onLoad(options: { c?: string; code?: string; ch?: string; scene?: string }) {
    try { this.input = parseInviteOptions(options); } catch (_error) { this.input = null; }
    if (!this.input) {
      this.setData({
        loading: false,
        error: '邀请参数无效或已过期',
        pageSubtitle: '邀请暂时无法打开，请稍后重试。',
      });
      return;
    }
    void this.load();
  },
  onShow() {
    if (this.input && authStore.getState().isAuthenticated && this.data.needsLogin) void this.load();
  },
  goLogin() {
    wx.navigateTo({ url: `${ROUTES.login}?from=invite` });
  },
  async load() {
    if (!this.input) return;
    if (!authStore.getState().isAuthenticated) {
      this.setData({
        loading: false,
        needsLogin: true,
        pageSubtitle: buildPageSubtitle({ loading: false, needsLogin: true, error: '', joined: false, canJoin: false }),
      });
      return;
    }
    this.setData({
      loading: true,
      needsLogin: false,
      error: '',
      notice: '',
      pageSubtitle: buildPageSubtitle({ loading: true, needsLogin: false, error: '', joined: false, canJoin: false }),
    });
    try {
      const summary = await inviteService.resolve(this.input);
      const canJoin = canJoinInvite(summary.status);
      this.setData({
        summary,
        statusText: inviteStatusText(summary.status),
        canJoin,
        joined: false,
        targetTypeLabel: targetTypeLabel(summary.targetType),
        joinPolicyLabel: joinPolicyLabel(summary.joinPolicy),
        joinButtonText: joinButtonText(summary.joinPolicy),
        pageSubtitle: buildPageSubtitle({
          loading: false,
          needsLogin: false,
          error: '',
          joined: false,
          canJoin,
          status: summary.status,
          targetType: summary.targetType,
        }),
        actionAside: buildActionAside({
          joined: false,
          canJoin,
          status: summary.status,
          policy: summary.joinPolicy,
        }),
      });
    } catch (error) {
      const message = errorText(error);
      this.setData({
        error: message,
        pageSubtitle: buildPageSubtitle({ loading: false, needsLogin: false, error: message, joined: false, canJoin: false }),
      });
    } finally {
      this.setData({ loading: false });
    }
  },
  async join() {
    if (!this.input || this.data.joining || !this.data.canJoin) return;
    this.setData({ joining: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      const result = await inviteService.join(this.input);
      const joined = result.status === 'ACTIVE';
      const canJoin = false;
      this.setData({
        statusText: inviteStatusText(result.status),
        canJoin,
        joined,
        summary: { ...this.data.summary, status: result.status },
        actionAside: buildActionAside({
          joined,
          canJoin,
          status: result.status,
          policy: this.data.summary.joinPolicy,
        }),
        pageSubtitle: buildPageSubtitle({
          loading: false,
          needsLogin: false,
          error: '',
          joined,
          canJoin,
          status: result.status,
          targetType: this.data.summary.targetType,
        }),
      });
    } catch (error) {
      this.setData({ notice: errorText(error) });
      if (error instanceof AppError && error.code === 'CONFLICT') void this.load();
    } finally {
      this.setData({ joining: false });
    }
  },
  openTarget() {
    const targetType = String(this.data.summary.targetType || '').toUpperCase();
    const targetId = String(this.data.summary.targetId || '').trim();
    if (!targetId) {
      showToast({ title: '缺少目标信息', icon: 'none' });
      return;
    }
    if (targetType === 'ACTIVITY') {
      wx.navigateTo({
        url: `${ROUTES.activityDetail}?id=${encodeURIComponent(targetId)}`,
      });
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.groupDetail}?id=${encodeURIComponent(targetId)}`,
    });
  },
});
