import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { runPostSuccess, navigateAfterSuccess, tryAfterSuccess } from '../../utils/post-success';
import { authStore } from '../../stores/auth';
import { AppError } from '../../services/http';
import { contentSafetyDraftService, savedSafetyDraftId } from '../../services/content-safety-drafts';
import { resolveRemoteMediaSrc } from '../../services/profile-media';
import { fileService } from '../../services/files';
import { clearPendingAvatar, getPendingAvatar, setPendingAvatar } from '../../services/pending-avatar';
import {
  uploadAvatarImage,
  userProfileService,
  validateProfileDraft,
} from '../../services/user-profile';

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '合';
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'SESSION_INVALID') return '登录已过期，请重新登录';
    if (error.code === 'VALIDATION_FAILED') return error.message || '资料校验未通过';
    if (error.code === 'CONTENT_REJECTED' || error.code === 'CONTENT_REVIEW_REQUIRED' || error.code === 'CONTENT_CHECK_UNAVAILABLE')
      return error.message || '内容安全审核未完成，请修改后重试';
    return error.message || '保存失败，请稍后重试';
  }
  return '保存失败，请检查网络后重试';
}

Page({
  editGeneration: 0,
  savedVersion: null as number | null,
  previewSeq: 0,
  data: {
    loading: true,
    submitting: false,
    uploading: false,
    error: '',
    successNotice: '',
    saveCompleted: false,
    nickname: '',
    bio: '',
    bioLength: 0,
    avatarUrl: '',
    avatarPreview: '',
    avatarLocalPath: '',
    avatarSizeBytes: 0,
    avatarInitial: '合',
    canSave: false,
    safetyDraftId: '',
  },

  onLoad(options: { draftId?: string }) {
    const draftId = options?.draftId || '';
    if (draftId) this.setData({ safetyDraftId: draftId });
  },

  onShow() {
    authStore.restore();
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    void this.load().then(() => {
      if (this.data.safetyDraftId) void this.loadSafetyDraft(this.data.safetyDraftId);
    });
  },

  async loadSafetyDraft(id: string) {
    try {
      const draft = await contentSafetyDraftService.detail(id);
      if (draft.kind !== 'PROFILE_EDIT') throw new Error('这条修改稿不能在资料页编辑');
      this.syncCanSave({ nickname: draft.snapshot.nickname ?? this.data.nickname, bio: draft.snapshot.bio ?? this.data.bio });
      this.setData({ bioLength: Array.from(this.data.bio).length, error: '上次修改未通过审核，请修改文字后保存' });
    } catch (error) {
      this.setData({ safetyDraftId: '', error: errorText(error) });
    }
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const profile = await userProfileService.get();
      this.applyProfile({
        nickname: profile.nickname || '',
        bio: profile.bio || '',
        avatarUrl: profile.avatarUrl || '',
      });
    } catch (error) {
      const { user } = authStore.getState();
      if (user) {
        this.applyProfile({
          nickname: user.nickname || '',
          bio: user.bio || '',
          avatarUrl: user.avatarUrl || '',
        });
        this.setData({ error: '' });
      } else {
        this.setData({ error: errorText(error) });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  applyProfile(input: { nickname: string; bio: string; avatarUrl: string }) {
    const nickname = (input.nickname || '').trim();
    const bio = input.bio || '';
    const remoteAvatar = input.avatarUrl || '';
    const previewSeq = ++this.previewSeq;
    this.setData({
      nickname,
      bio,
      bioLength: Array.from(bio).length,
      avatarUrl: remoteAvatar,
      avatarPreview: getPendingAvatar(authStore.getState().user?.id || ''),
      avatarLocalPath: '',
      avatarSizeBytes: 0,
      avatarInitial: nameInitial(nickname || '合'),
      canSave: Boolean(nickname),
      error: '',
    });
    if (!remoteAvatar) return;
    clearPendingAvatar(authStore.getState().user?.id || '');
    void resolveRemoteMediaSrc(remoteAvatar).then((src) => {
      if (previewSeq !== this.previewSeq) return;
      if (this.data.avatarLocalPath) return;
      if (src) this.setData({ avatarPreview: src });
    });
  },

  syncCanSave(extra: { nickname?: string; bio?: string } = {}) {
    const nickname = typeof extra.nickname === 'string' ? extra.nickname : this.data.nickname;
    this.setData({
      ...extra,
      canSave: Boolean((nickname || '').trim()),
      avatarInitial: nameInitial((nickname || '').trim() || '合'),
    });
  },

  onNicknameInput(event: WechatMiniprogram.Input) {
    if (event.detail.value !== this.data.nickname) this.startNewEdit();
    this.setData({ error: '' });
    this.syncCanSave({ nickname: event.detail.value });
  },

  onNicknameBlur(event: WechatMiniprogram.Input) {
    const nickname = (event.detail.value || '').trim();
    if (nickname !== this.data.nickname) this.startNewEdit();
    this.syncCanSave({ nickname });
  },

  onBioInput(event: WechatMiniprogram.TextareaInput) {
    const bio = event.detail.value || '';
    if (bio !== this.data.bio) this.startNewEdit();
    this.setData({
      bio,
      bioLength: Array.from(bio).length,
      error: '',
    });
  },

  onChooseAvatar(event: WechatMiniprogram.TouchEvent) {
    if (this.data.submitting || this.data.uploading) return;
    const detail = event.detail as { avatarUrl?: string };
    const path = (detail.avatarUrl || '').trim();
    if (!path) return;
    this.startNewEdit();
    this.setData({
      avatarLocalPath: path,
      avatarPreview: path,
      avatarSizeBytes: 0,
      error: '',
    });
    // chooseAvatar 不返回 size；本地上传会话会校验 sizeBytes 与 PUT 正文一致
    wx.getFileSystemManager().getFileInfo({
      filePath: path,
      success: (result) => {
        if (this.data.avatarLocalPath !== path) return;
        this.setData({ avatarSizeBytes: result.size || 0 });
      },
      fail: () => {
        if (this.data.avatarLocalPath !== path) return;
        this.setData({ error: '无法读取头像文件，请重新选择' });
      },
    });
  },

  async submit() {
    if (this.data.submitting || this.data.uploading) return;
    if (this.savedVersion !== null) {
      this.returnAfterSave();
      return;
    }
    const version = authStore.getSessionVersion();
    const generation = this.editGeneration;
    const current = () => authStore.isCurrentSession(version) && this.editGeneration === generation;
    const nickname = (this.data.nickname || '').trim();
    const bio = (this.data.bio || '').trim();
    const invalid = validateProfileDraft({ nickname, bio });
    if (invalid) {
      this.setData({ error: invalid, canSave: Boolean(nickname) });
      return;
    }

    this.setData({ submitting: true, error: '' });
    try {
      const payload: { nickname: string; bio: string; avatarUrl?: string | null } = {
        nickname,
        bio,
      };
      let uploadedFileId = '';
      let localPreview = '';
      if (this.data.avatarLocalPath) {
        this.setData({ uploading: true });
        const uploaded = await uploadAvatarImage({
          path: this.data.avatarLocalPath,
          sizeBytes: this.data.avatarSizeBytes || 1,
        });
        if (!current()) return;
        // 落库存 fileId；短链只有约 60 秒，不能写入资料
        localPreview = this.data.avatarLocalPath;
        uploadedFileId = uploaded.fileId;
        payload.avatarUrl = uploaded.fileId;
        this.setData({ uploading: false });
      }
      let profile;
      const fromSafetyDraft = Boolean(this.data.safetyDraftId);
      if (fromSafetyDraft) {
        await contentSafetyDraftService.updateProfile(this.data.safetyDraftId, payload);
        if (!current()) return;
        profile = await contentSafetyDraftService.retryProfile(this.data.safetyDraftId);
      } else {
        profile = await userProfileService.update(payload);
      }
      if (!current()) return;
      this.savedVersion = version;
      tryAfterSuccess(() => this.setData({ safetyDraftId: '', saveCompleted: true,
        avatarLocalPath: '', successNotice: '资料已保存', error: '' }));
      const userId = authStore.getState().user?.id || '';
      let avatarPending = false;
      const warnings = await runPostSuccess([
        ...(fromSafetyDraft ? [{ label: '资料刷新', run: async () => {
          const refreshed = await userProfileService.get();
          return !refreshed.localSyncFailed;
        } }] : []),
        { label: '本地资料同步', run: () => !profile.localSyncFailed },
        { label: '头像状态更新', run: async () => {
          if (uploadedFileId && !profile.avatarUrl) {
            const file = await fileService.metadata(uploadedFileId);
            if (!current()) return;
            if (file.auditStatus !== 'PENDING') {
              throw new AppError('头像暂未展示，请稍后重试', 'AVATAR_NOT_VISIBLE');
            }
            avatarPending = true;
            setPendingAvatar(userId, uploadedFileId, localPreview);
            this.setData({ avatarLocalPath: '', avatarPreview: localPreview });
          } else {
            clearPendingAvatar(userId);
            this.setData({ avatarLocalPath: '', avatarPreview: localPreview || this.data.avatarPreview });
          }
        } },
      ], current);
      if (!current()) return;
      const notice = warnings.length ? `资料已保存，${warnings.join('、')}未完成，请返回资料页刷新确认`
        : avatarPending ? '资料已保存，头像审核中' : '资料已保存';
      tryAfterSuccess(() => this.setData({ successNotice: notice, error: '' }));
      tryAfterSuccess(() => showToast({ title: avatarPending ? '已保存，头像审核中' : '已保存', icon: avatarPending ? 'none' : 'success' }));
      if (!warnings.length) this.returnAfterSave();
    } catch (error) {
      if (!current()) return;
      if (this.savedVersion !== null) {
        tryAfterSuccess(() => this.setData({ error: '', successNotice: '资料已保存，页面更新未完成，请返回资料页确认' }));
        return;
      }
      const draftId = savedSafetyDraftId(error) || this.data.safetyDraftId;
      this.setData({
        error: `${errorText(error)}${draftId ? '；修改稿已保存 7 天，可直接修改后重试' : ''}`,
        uploading: false,
        safetyDraftId: draftId,
      });
    } finally {
      this.setData({ submitting: false, uploading: false });
    }
  },

  startNewEdit() {
    this.editGeneration++;
    this.savedVersion = null;
    this.setData({ saveCompleted: false, successNotice: '' });
  },

  returnAfterSave() {
    const version = this.savedVersion;
    if (version === null || !authStore.isCurrentSession(version)) return;
    navigateAfterSuccess(fail => wx.navigateBack({ delta: 1, fail }),
      () => this.setData({ successNotice: `${this.data.successNotice || '资料已保存'}；返回未完成，可再次点击返回` }),
      () => this.savedVersion === version && authStore.isCurrentSession(version));
  },
});
