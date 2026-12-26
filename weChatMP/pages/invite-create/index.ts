import { showToast } from '../../utils/ui-overlay';
import {
  inviteService,
  downloadInviteAsset,
  buildInviteSharePath,
  InviteSummary,
  CardCarrier,
  InviteTargetType,
} from '../../services/invites';
import { openToMembersCopy } from '../../services/activities';
import { AppError } from '../../services/http';
import {
  classifyAlbumSaveError,
  composeInvitePoster,
  isInviteAssetExpired,
  savePosterToAlbum,
} from '../../utils/invite-poster';

type ShareMethod = 'card' | 'link' | 'miniCode' | 'poster';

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

const DAYS_OPTIONS = Array.from({ length: 30 }, (_, i) => String(i + 1));
const MAX_USES_OPTIONS = ['不限制', ...Array.from({ length: 10 }, (_, i) => String(i + 1))];
const MAX_USES_LABELS = ['不限制', ...Array.from({ length: 10 }, (_, i) => `${i + 1} 次`)];
const SHARE_METHODS: ShareMethod[] = ['card', 'link', 'miniCode', 'poster'];
const SHARE_METHOD_LABELS = ['微信卡片', '邀请链接', '小程序码', '邀请海报'];
const DEFAULT_DAYS_INDEX = 6; // 7 天
const DEFAULT_MAX_USES_INDEX = 0; // 不限制
const DEFAULT_SHARE_METHOD_INDEX = 0;

Page({
  card: null as CardCarrier | null,
  draftDaysIndex: DEFAULT_DAYS_INDEX,
  draftMaxUsesIndex: DEFAULT_MAX_USES_INDEX,
  draftShareMethodIndex: DEFAULT_SHARE_METHOD_INDEX,
  revealTimer: 0 as ReturnType<typeof setTimeout> | 0,
  data: {
    targetType: 'GROUP' as InviteTargetType,
    targetTypeLabel: '圈子邀请',
    targetId: '',
    daysOptions: DAYS_OPTIONS,
    daysIndex: DEFAULT_DAYS_INDEX,
    maxUsesOptions: MAX_USES_OPTIONS,
    maxUsesLabels: MAX_USES_LABELS,
    maxUsesIndex: DEFAULT_MAX_USES_INDEX,
    shareMethodLabels: SHARE_METHOD_LABELS,
    shareMethodIndex: DEFAULT_SHARE_METHOD_INDEX,
    activeShareMethod: SHARE_METHODS[DEFAULT_SHARE_METHOD_INDEX] as ShareMethod,
    showDaysPicker: false,
    draftDaysValue: [DEFAULT_DAYS_INDEX] as number[],
    showMaxUsesPicker: false,
    draftMaxUsesValue: [DEFAULT_MAX_USES_INDEX] as number[],
    showShareMethodPicker: false,
    draftShareMethodValue: [DEFAULT_SHARE_METHOD_INDEX] as number[],
    resultVisible: false,
    resultReveal: false,
    busy: false,
    error: '',
    invite: {} as InviteSummary,
    expiresLabel: '',
    maxUsesLabel: '',
    cardReady: false,
    linkCopied: false,
    miniCodePath: '',
    posterPath: '',
    posterWidth: 750,
    posterHeight: 1200,
    canOpenSetting: false,
    inviteOnlyHint: '',
  },
  clearRevealTimer() {
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = 0;
    }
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
    this.clearRevealTimer();
    this.card = null;
    this.setData({
      invite: {} as InviteSummary,
      miniCodePath: '',
      posterPath: '',
      cardReady: false,
      linkCopied: false,
      expiresLabel: '',
      maxUsesLabel: '',
      resultVisible: false,
      resultReveal: false,
    });
  },
  noop() {},
  closeAllPickers() {
    this.setData({
      showDaysPicker: false,
      showMaxUsesPicker: false,
      showShareMethodPicker: false,
    });
  },
  openDaysPicker() {
    if (this.data.invite.id) return;
    const daysIndex = Math.max(0, Math.min(DAYS_OPTIONS.length - 1, this.data.daysIndex));
    this.draftDaysIndex = daysIndex;
    this.setData({
      showDaysPicker: true,
      showMaxUsesPicker: false,
      showShareMethodPicker: false,
      draftDaysValue: [daysIndex],
    });
  },
  onDaysPickerChange(event: WechatMiniprogram.PickerViewChange) {
    const index = Number((event.detail.value || [])[0] || 0);
    this.draftDaysIndex = Math.max(0, Math.min(DAYS_OPTIONS.length - 1, index));
    this.setData({ draftDaysValue: [this.draftDaysIndex] });
  },
  cancelDaysPicker() {
    this.setData({ showDaysPicker: false });
  },
  confirmDaysPicker() {
    this.setData({
      showDaysPicker: false,
      daysIndex: this.draftDaysIndex,
    });
  },
  openMaxUsesPicker() {
    if (this.data.invite.id) return;
    const maxUsesIndex = Math.max(0, Math.min(MAX_USES_OPTIONS.length - 1, this.data.maxUsesIndex));
    this.draftMaxUsesIndex = maxUsesIndex;
    this.setData({
      showMaxUsesPicker: true,
      showDaysPicker: false,
      showShareMethodPicker: false,
      draftMaxUsesValue: [maxUsesIndex],
    });
  },
  onMaxUsesPickerChange(event: WechatMiniprogram.PickerViewChange) {
    const index = Number((event.detail.value || [])[0] || 0);
    this.draftMaxUsesIndex = Math.max(0, Math.min(MAX_USES_OPTIONS.length - 1, index));
    this.setData({ draftMaxUsesValue: [this.draftMaxUsesIndex] });
  },
  cancelMaxUsesPicker() {
    this.setData({ showMaxUsesPicker: false });
  },
  confirmMaxUsesPicker() {
    this.setData({
      showMaxUsesPicker: false,
      maxUsesIndex: this.draftMaxUsesIndex,
    });
  },
  openShareMethodPicker() {
    const shareMethodIndex = Math.max(0, Math.min(SHARE_METHODS.length - 1, this.data.shareMethodIndex));
    this.draftShareMethodIndex = shareMethodIndex;
    this.setData({
      showShareMethodPicker: true,
      showDaysPicker: false,
      showMaxUsesPicker: false,
      draftShareMethodValue: [shareMethodIndex],
    });
  },
  onShareMethodPickerChange(event: WechatMiniprogram.PickerViewChange) {
    const index = Number((event.detail.value || [])[0] || 0);
    this.draftShareMethodIndex = Math.max(0, Math.min(SHARE_METHODS.length - 1, index));
    this.setData({ draftShareMethodValue: [this.draftShareMethodIndex] });
  },
  cancelShareMethodPicker() {
    this.setData({ showShareMethodPicker: false });
  },
  confirmShareMethodPicker() {
    this.setData({
      showShareMethodPicker: false,
      shareMethodIndex: this.draftShareMethodIndex,
    });
  },
  showResultPanel() {
    this.clearRevealTimer();
    this.setData({ resultVisible: true, resultReveal: false });
    wx.nextTick(() => {
      this.setData({ resultReveal: true });
    });
  },
  resetShareArtifacts() {
    this.card = null;
    this.setData({
      cardReady: false,
      linkCopied: false,
      miniCodePath: '',
      posterPath: '',
      canOpenSetting: false,
      error: '',
    });
  },
  async generateSelectedShare(method: ShareMethod) {
    if (method === 'card') {
      await this.prepareCard();
      return;
    }
    if (method === 'link') {
      await this.copyLink();
      return;
    }
    if (method === 'miniCode') {
      await this.showMiniCode();
      return;
    }
    await this.generatePoster();
  },
  async create() {
    if (this.data.busy || !this.data.targetId) return;
    const method = SHARE_METHODS[this.data.shareMethodIndex] || 'card';

    if (this.data.invite.id) {
      this.closeAllPickers();
      this.resetShareArtifacts();
      this.setData({ activeShareMethod: method });
      this.showResultPanel();
      await this.generateSelectedShare(method);
      return;
    }

    const days = Number(this.data.daysOptions[this.data.daysIndex]);
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      this.setData({ error: '有效天数需为 1–30 天' });
      return;
    }
    const maxUsesRaw = this.data.maxUsesOptions[this.data.maxUsesIndex];
    const maxUses = maxUsesRaw === '不限制' ? undefined : Number(maxUsesRaw);
    if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10)) {
      this.setData({ error: '使用次数需为 1–10 或不限制' });
      return;
    }

    this.closeAllPickers();
    this.resetShareArtifacts();
    this.setData({ busy: true, error: '', canOpenSetting: false, activeShareMethod: method });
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
        busy: false,
      });
      this.showResultPanel();
      await this.generateSelectedShare(method);
    } catch (error) {
      this.setData({ error: errorText(error), busy: false });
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
    const code = this.data.invite.code;
    if (!this.card || !code || Date.parse(this.card.expiresAt) <= Date.now()) {
      return { title: '邀请已失效', path: 'pages/activities/index' };
    }
    // Always land on invite page; do not trust backend card.path (may point at group-detail).
    return {
      title: this.card.title,
      path: buildInviteSharePath(code, this.card.channelId),
    };
  },
  async copyLink() {
    if (this.data.busy || !this.data.invite.code) return;
    this.setData({ busy: true, error: '', canOpenSetting: false });
    try {
      const link = await inviteService.link(this.data.invite.id, this.data.invite.code);
      await new Promise<void>((resolve, reject) => {
        wx.setClipboardData({
          data: link.urlLink,
          success: () => resolve(),
          fail: (err) => reject(err),
        });
      });
      this.setData({ linkCopied: true });
    } catch (error) {
      this.setData({ error: errorText(error), linkCopied: false });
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
      showToast({ title: '已保存到相册', icon: 'success' });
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
          showToast({ title: '已开启权限，可再次保存', icon: 'none' });
        }
      },
    });
  },
});
