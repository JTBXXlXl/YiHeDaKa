import { inviteService, downloadInviteAsset, InviteSummary, CardCarrier, InviteTargetType } from '../../services/invites';
import { openToMembersCopy } from '../../services/activities';
import { AppError } from '../../services/http';
import {
  classifyAlbumSaveError,
  composeInvitePoster,
  isInviteAssetExpired,
  savePosterToAlbum,
} from '../../utils/invite-poster';

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'WECHAT_SHARE_REJECTED') {
      return error.message.includes('正式版')
        ? error.message
        : '微信拒绝生成分享内容：请确认小程序已发布正式版且页面路径有效';
    }
    if (error.code === 'WECHAT_SHARE_UNAVAILABLE') {
      return '微信分享服务暂不可用，请稍后重试；邀请链接需小程序已有正式版';
    }
    return error.message;
  }
  return classifyAlbumSaveError(error).message;
}

function targetTypeLabel(type: InviteTargetType): string {
  return type === 'GROUP' ? '圈子邀请' : '活动邀请';
}

function formatExpiresLabel(expiresAt?: string): string {
  if (!expiresAt) return '未设置';
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return expiresAt;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function maxUsesLabel(maxUses?: number): string {
  if (!maxUses) return '';
  return `最多 ${maxUses} 次`;
}

Page({
  card: null as CardCarrier | null,
  data: {
    targetType: 'GROUP' as InviteTargetType,
    targetTypeLabel: '圈子邀请',
    targetId: '',
    daysText: '7',
    dayOptions: [7, 14, 30],
    maxUsesText: '',
    busy: false,
    error: '',
    invite: {} as InviteSummary,
    expiresLabel: '',
    maxUsesLabel: '',
    cardReady: false,
    miniCodePath: '',
    posterPath: '',
    posterWidth: 750,
    posterHeight: 1200,
    canOpenSetting: false,
    inviteOnlyHint: '',
  },
  onLoad(options: { type?: string; id?: string; inviteOnly?: string }) {
    if ((options.type !== 'GROUP' && options.type !== 'ACTIVITY') || !options.id) {
      this.setData({ error: '邀请目标无效' });
      return;
    }
    const inviteOnly =
      options.type === 'ACTIVITY' && (options.inviteOnly === '1' || options.inviteOnly === 'true');
    this.setData({
      targetType: options.type,
      targetTypeLabel: targetTypeLabel(options.type),
      targetId: options.id,
      inviteOnlyHint: inviteOnly ? openToMembersCopy.inviteCreateHint : '',
    });
  },
  onUnload() {
    this.card = null;
    this.setData({
      invite: {} as InviteSummary,
      miniCodePath: '',
      posterPath: '',
      cardReady: false,
      expiresLabel: '',
      maxUsesLabel: '',
    });
  },
  daysInput(event: WechatMiniprogram.Input) { this.setData({ daysText: event.detail.value }); },
  selectDays(event: WechatMiniprogram.TouchEvent) {
    const days = event.currentTarget.dataset.days;
    if (days === undefined || days === null) return;
    this.setData({ daysText: String(days) });
  },
  maxUsesInput(event: WechatMiniprogram.Input) { this.setData({ maxUsesText: event.detail.value }); },
  async create() {
    if (this.data.busy || this.data.invite.id || !this.data.targetId) return;
    const days = Number(this.data.daysText);
    if (!Number.isInteger(days) || days < 1 || days > 30) { this.setData({ error: '有效天数需为 1–30 天' }); return; }
    const maxUses = this.data.maxUsesText ? Number(this.data.maxUsesText) : undefined;
    if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000)) {
      this.setData({ error: '使用次数需为 1–10000' });
      return;
    }
    this.setData({ busy: true, error: '', canOpenSetting: false });
    try {
      const invite = await inviteService.create({
        targetType: this.data.targetType,
        targetId: this.data.targetId,
        expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
        ...(maxUses ? { maxUses } : {}),
      });
      this.setData({
        invite,
        expiresLabel: formatExpiresLabel(invite.expiresAt),
        maxUsesLabel: maxUsesLabel(invite.maxUses ?? maxUses),
      });
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
  async prepareCard() {
    if (this.data.busy || !this.data.invite.code) return;
    this.setData({ busy: true, error: '', canOpenSetting: false });
    try {
      this.card = await inviteService.card(this.data.invite.id, this.data.invite.code);
      this.setData({ cardReady: true });
    } catch (error) {
      this.setData({ error: errorText(error), cardReady: false });
    } finally {
      this.setData({ busy: false });
    }
  },
  onShareAppMessage() {
    if (!this.card || Date.parse(this.card.expiresAt) <= Date.now()) {
      return { title: '邀请已失效', path: 'pages/activities/index' };
    }
    return { title: this.card.title, path: this.card.path };
  },
  async copyLink() {
    if (this.data.busy || !this.data.invite.code) return;
    this.setData({ busy: true, error: '', canOpenSetting: false });
    try {
      const link = await inviteService.link(this.data.invite.id, this.data.invite.code);
      wx.setClipboardData({ data: link.urlLink });
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
  async showMiniCode() {
    if (this.data.busy || !this.data.invite.code) return;
    this.setData({ busy: true, error: '', miniCodePath: '', canOpenSetting: false });
    try {
      const code = await inviteService.miniCode(this.data.invite.id, this.data.invite.code);
      if (isInviteAssetExpired(code.assetExpiresAt)) throw new AppError('素材已过期，请重新生成', 'POSTER_ASSET_INVALID');
      const file = await downloadInviteAsset(code.assetPath);
      this.setData({ miniCodePath: file });
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
  async generatePoster() {
    if (this.data.busy || !this.data.invite.code) return;
    this.setData({ busy: true, error: '', posterPath: '', canOpenSetting: false });
    try {
      const poster = await inviteService.poster(this.data.invite.id, this.data.invite.code);
      if (isInviteAssetExpired(poster.assetExpiresAt)) {
        throw new AppError('素材已过期，请重新生成', 'POSTER_ASSET_INVALID');
      }
      this.setData({
        posterWidth: poster.size?.width || 750,
        posterHeight: poster.size?.height || 1200,
      });
      const qrPath = await downloadInviteAsset(poster.qrAssetPath);
      // wait a tick so canvas size bindings apply before measuring the node
      await new Promise<void>((resolve) => wx.nextTick(() => resolve()));
      const posterPath = await composeInvitePoster({
        query: () => this.createSelectorQuery(),
        config: poster,
        qrPath,
        logoPath: '/assets/brand-logo.png',
      });
      this.setData({ posterPath });
    } catch (error) {
      this.setData({ error: errorText(error), posterPath: '' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async savePoster() {
    if (this.data.busy || !this.data.posterPath) return;
    this.setData({ busy: true, error: '', canOpenSetting: false });
    try {
      await savePosterToAlbum(this.data.posterPath);
      wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      const code = error instanceof AppError ? String(error.code) : classifyAlbumSaveError(error).code;
      this.setData({
        error: errorText(error),
        canOpenSetting: code === 'ALBUM_AUTH_DENIED' || code === 'ALBUM_AUTH_UNAVAILABLE',
      });
    } finally {
      this.setData({ busy: false });
    }
  },
  openAlbumSetting() {
    wx.openSetting({
      success: (opened) => {
        if (opened.authSetting['scope.writePhotosAlbum']) {
          this.setData({ error: '', canOpenSetting: false });
          wx.showToast({ title: '已开启权限，可再次保存', icon: 'none' });
        }
      },
    });
  },
});
