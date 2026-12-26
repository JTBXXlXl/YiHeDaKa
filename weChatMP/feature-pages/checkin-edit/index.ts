import { showModal, showToast } from '../../utils/ui-overlay';
import { captureAccountCacheScope } from '../../utils/account-cache';
import { runPostSuccess, navigateAfterSuccess, tryAfterSuccess } from '../../utils/post-success';
import { bindAccountPage, accountPageCurrent, type AccountPage } from '../../utils/account-page';
import { activityService, Activity } from '../../services/activities';
import {
  canDeleteCheckin,
  canEditCheckin,
  canVoidCheckin,
  checkinRecordStore,
  checkinService,
  editWindowLabel,
  mapCheckinError,
  readContentRule,
  validateCheckinTitle,
  validateVoidReason,
  type CheckinLocalRecord,
  type EditCheckinInput,
} from '../../services/checkins';
import { checkinHistoryService, resolvePreviewUrl, absoluteAccessUrl, type HistoryFile } from '../../services/checkin-history';
import { fileService } from '../../services/files';
import { AppError } from '../../services/http';
import { LocationSnapshot } from '../../services/locations';
import { pendingOperationInput, runPendingOperation } from '../../utils/pending-operation';
import { newUuid } from '../../utils/uuid';
import { ROUTES } from '../../constants/routes';
import { harvestSubscribeQuota } from '../../services/reminders';

interface ExistingAttachment {
  id: string;
  originalName: string;
  category: string;
  typeLabel: string;
  isImage: boolean;
  isAudio: boolean;
  previewUrl: string;
  audio: { fileId: string; durationMs: number; canPlay: boolean };
}

Page({
  committedEdit: false,
  accountPage: null as AccountPage | null,
  data: {
    saveCompleted: false,
    savedMessage: '',
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    activityId: '',
    activity: {} as Activity,
    record: null as CheckinLocalRecord | null,
    editHint: '',
    canEditForm: false,
    canDelete: false,
    canVoid: false,
    needsDeleteReason: false,
    deleteHelp: '',
    voidReason: '',
    textEnabled: false,
    textMaxLength: 5000,
    imageEnabled: false,
    fileEnabled: false,
    videoEnabled: false,
    audioEnabled: false,
    audioMaxCount: 3,
    audioMinDurationMs: 1000,
    audioMaxDurationMs: 600000,
    locationEnabled: false,
    diaryTitle: '',
    text: '',
    existingFiles: [] as ExistingAttachment[],
    removedFileIds: [] as string[],
    previewBusy: false,
    clearLocation: false,
    batchId: '',
    attachmentSummary: '',
    attachmentsReady: true,
    videoReady: true,
    audioReady: true,
    newAttachmentIds: [] as string[],
    newVideoIds: [] as string[],
    newAudioIds: [] as string[],
    location: null as LocationSnapshot | null,
    locationTouched: false,
    existingFileCount: 0,
    canSave: false,
    pendingAction: '',
    showRecorder: false,
    showVideo: false,
    pickImageSignal: 0,
    pickFileSignal: 0,
  },

  onUnload() { this.accountPage?.dispose(); },

  onLoad(options: { id?: string }) {
    this.accountPage = bindAccountPage(this, { record: null, activity: null, diaryTitle: '', text: '', voidReason: '', location: null, existingFiles: [], removedFileIds: [], attachmentSummary: '', newAttachmentIds: [], newVideoIds: [], newAudioIds: [], canEditForm: false, canSave: false, canDelete: false, canVoid: false, saveCompleted: false, savedMessage: '', pendingAction: '', loading: false, busy: false, error: '登录身份已变更，请重新进入页面' });
    this.setData({ id: options.id || '' });
    this.syncPendingAction();
    void this.bootstrap();
  },

  syncPendingAction() {
    const previous = pendingOperationInput<{ operation: string }>(`checkin-action:${this.data.id}`);
    this.setData({ pendingAction: previous?.operation || '' });
  },

  retryPendingAction() {
    const previous = pendingOperationInput<{ operation: string }>(`checkin-action:${this.data.id}`);
    if (previous?.operation === 'EDIT') return this.onSave();
    if (previous?.operation === 'DELETE' || previous?.operation === 'VOID') return this.runLifecycle(previous.operation);
    return Promise.resolve();
  },

  async bootstrap() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少记录 ID' });
      return;
    }
    let record = checkinRecordStore.load(this.data.id, scope);
    const userId = scope?.userId;
    let detailFiles: HistoryFile[] = [];
    try {
      const detail = await checkinHistoryService.detail(this.data.id);
      if (!accountPageCurrent(this.accountPage, scope)) return;
      detailFiles = detail.version.files;
      const diaryTitle =
        detail.version.title != null && String(detail.version.title).trim()
          ? String(detail.version.title).trim()
          : record?.title || '';
      if (!record) {
        record = {
          id: detail.id,
          activityId: detail.activityId,
          activityTitle: detail.activityTitle,
          versionId: detail.version.id,
          status: detail.status as CheckinLocalRecord['status'],
          submittedAt: detail.submittedAt,
          deletedAt: detail.deletedAt,
          isOwner: detail.userId === userId,
          isActivityOwner: false,
          title: diaryTitle,
          text: detail.version.contentText || '',
          fileIds: detail.version.files.map((file) => file.id),
          versions: [],
          updatedAt: new Date().toISOString(),
        };
        if (!accountPageCurrent(this.accountPage, scope)) return;
        checkinRecordStore.save(record, scope);
      } else {
        record = {
          ...record,
          isOwner: detail.userId === userId,
          title: diaryTitle || record.title,
          text: detail.version.contentText || '',
          status: detail.status as CheckinLocalRecord['status'],
          submittedAt: detail.submittedAt,
          deletedAt: detail.deletedAt,
          versionId: detail.version.id,
          fileIds: detail.version.files.map((file) => file.id),
        };
        if (!accountPageCurrent(this.accountPage, scope)) return;
        checkinRecordStore.save(record, scope);
      }
    } catch {
      if (!accountPageCurrent(this.accountPage, scope)) return;
      // 详情不可用时回退本地缓存
    }
    if (!record) {
      this.setData({
        loading: false,
        error: '无法加载打卡记录，请从详情页进入编辑。',
      });
      return;
    }
    try {
      const [activity, batchId] = await Promise.all([
        activityService.get(record.activityId),
        newUuid(),
      ]);
      if (!accountPageCurrent(this.accountPage, scope)) return;
      record = {
        ...record,
        isActivityOwner: activity.ownerId === userId,
      };
      if (!accountPageCurrent(this.accountPage, scope)) return;
      checkinRecordStore.save(record, scope);
      const canEditForm = canEditCheckin(record);
      const canDelete = canDeleteCheckin(record);
      const canVoid = canVoidCheckin(record);
      // 本人删除走可恢复 DELETE；圈主/活动主删除他人走作废并填写原因
      const needsDeleteReason = canVoid && !canDelete;
      if (!canEditForm && !canDelete && !canVoid) {
        this.setData({
          loading: false,
          error: '当前不可编辑或管理该记录',
        });
        return;
      }
      const content = readContentRule(activity);
      this.setData({
        loading: false,
        record,
        activity,
        activityId: record.activityId,
        batchId,
        editHint: canEditForm ? editWindowLabel(record) : '可在此删除该打卡记录',
        canEditForm,
        canDelete,
        canVoid,
        needsDeleteReason,
        deleteHelp: needsDeleteReason
          ? '删除后不可恢复，请填写说明原因。'
          : '删除后 7 天内可恢复。',
        textEnabled: content.text.enabled,
        textMaxLength: content.text.maxLength || 5000,
        imageEnabled: content.image.enabled,
        fileEnabled: content.file.enabled,
        videoEnabled: Boolean(content.video?.enabled),
        audioEnabled: Boolean(content.audio?.enabled),
        audioMaxCount: content.audio?.maxCount ?? 1,
        audioMinDurationMs: content.audio?.minDurationMs ?? 1000,
        audioMaxDurationMs: content.audio?.maxDurationMs ?? 600000,
        // TEMP 2026-11-19：暂时关闭定位打卡（原：Boolean(content.location?.enabled)）
        locationEnabled: false,
        diaryTitle: (record.title || '').trim(),
        text: record.text || '',
        existingFileCount: record.fileIds?.length || 0,
        removedFileIds: [],
        existingFiles: (record.fileIds || []).map((id, index) => this.attachmentView(
          detailFiles.find(file => file.id === id) || { id, originalName: `附件 ${index + 1}`, category: 'FILE', mimeType: '', sizeBytes: 0, status: '' },
        )),
        canSave: canEditForm,
        showRecorder: false,
        showVideo: false,
        pickImageSignal: 0,
        pickFileSignal: 0,
      });
      void this.loadExistingPreviews();
    } catch (error) {
      this.setData({
        loading: false,
        error: error instanceof AppError ? error.message : '加载活动失败',
      });
    }
  },

  attachmentView(file: HistoryFile): ExistingAttachment {
    const isImage = file.category === 'IMAGE' || /^image\//i.test(file.mimeType);
    const isAudio = file.category === 'AUDIO' || /^audio\//i.test(file.mimeType);
    return {
      id: file.id, originalName: file.originalName, category: file.category,
      typeLabel: isImage ? '图片' : isAudio ? '录音' : file.category === 'VIDEO' ? '视频' : '文件',
      isImage, isAudio, previewUrl: '',
      audio: { fileId: file.id, durationMs: file.audioDurationMs || 0, canPlay: file.status === 'BOUND' || file.status === 'UPLOADED' },
    };
  },

  async loadExistingPreviews() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    await Promise.all(this.data.existingFiles.map(async file => {
      try {
        const metadata = await fileService.metadata(file.id);
        if (!accountPageCurrent(this.accountPage, scope)) return;
        const next = this.attachmentView(metadata);
        next.audio.durationMs = file.audio.durationMs || next.audio.durationMs;
        if (next.isImage) next.previewUrl = await resolvePreviewUrl(file.id);
        if (!accountPageCurrent(this.accountPage, scope)) return;
        this.setData({ existingFiles: this.data.existingFiles.map(item => item.id === file.id ? next : item) });
      } catch {
        // Keep the row and its removal control even when a preview is unavailable.
      }
    }));
  },

  removeExistingFile(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || this.data.pendingAction || !this.data.canEditForm) return;
    const id = String(event.currentTarget.dataset.id || '');
    if (!this.data.existingFiles.some(file => file.id === id)) return;
    const existingFiles = this.data.existingFiles.filter(file => file.id !== id);
    this.setData({ existingFiles, existingFileCount: existingFiles.length,
      removedFileIds: [...new Set([...this.data.removedFileIds, id])] });
  },

  async previewExistingFile(event: WechatMiniprogram.TouchEvent) {
    const file = this.data.existingFiles.find(item => item.id === event.currentTarget.dataset.id);
    if (!file || file.isAudio || this.data.previewBusy) return;
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    this.setData({ previewBusy: true });
    try {
      if (file.isImage) {
        const url = await resolvePreviewUrl(file.id);
        if (!accountPageCurrent(this.accountPage, scope)) return;
        if (url) wx.previewImage({ current: url, urls: [url] });
      } else {
        const access = await fileService.access(file.id, file.category === 'VIDEO' ? 'PREVIEW' : 'DOWNLOAD');
        if (!accountPageCurrent(this.accountPage, scope)) return;
        const url = absoluteAccessUrl(access.url);
        if (file.category === 'VIDEO') {
          wx.previewMedia({ sources: [{ url, type: 'video' }] });
        } else {
          const downloaded = await new Promise<WechatMiniprogram.DownloadFileSuccessCallbackResult>((resolve, reject) => {
            wx.downloadFile({ url, success: resolve, fail: reject });
          });
          if (!accountPageCurrent(this.accountPage, scope)) return;
          if (downloaded.statusCode >= 400) throw new Error('下载失败');
          wx.openDocument({ filePath: downloaded.tempFilePath, showMenu: true,
            fail: () => showToast({ title: '该文件暂不支持预览', icon: 'none' }) });
        }
      }
    } catch {
      if (accountPageCurrent(this.accountPage, scope)) showToast({ title: '附件暂时无法预览', icon: 'none' });
    } finally {
      if (accountPageCurrent(this.accountPage, scope)) this.setData({ previewBusy: false });
    }
  },

  onTitleInput(event: WechatMiniprogram.Input) {
    this.setData({ diaryTitle: event.detail.value });
  },

  onTextInput(event: WechatMiniprogram.Input) {
    this.setData({ text: event.detail.value });
  },
  onClearLocation(event: WechatMiniprogram.SwitchChange) {
    this.setData({ clearLocation: Boolean(event.detail.value), locationTouched: true });
  },
  pickImage() {
    if (this.data.busy || !this.data.imageEnabled) return;
    this.setData({ pickImageSignal: this.data.pickImageSignal + 1 });
  },

  pickFile() {
    if (this.data.busy || !this.data.fileEnabled) return;
    this.setData({ pickFileSignal: this.data.pickFileSignal + 1 });
  },

  toggleRecorder() {
    if (this.data.busy || !this.data.activityId) {
      showToast({ title: '暂时无法录音', icon: 'none' });
      return;
    }
    this.setData({ showRecorder: !this.data.showRecorder });
  },

  toggleVideo() {
    if (this.data.busy || !this.data.videoEnabled) return;
    this.setData({ showVideo: !this.data.showVideo });
  },

  onAttachmentChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean; uploadedFileIds?: string[]; summary?: string };
    this.setData({
      attachmentSummary: detail.summary || '',
      attachmentsReady: detail.ready,
      newAttachmentIds: detail.uploadedFileIds || [],
    });
  },
  onVideoChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean; uploadedFileIds?: string[] };
    this.setData({
      videoReady: detail.ready,
      newVideoIds: detail.uploadedFileIds || [],
    });
  },
  onAudioChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready?: boolean; uploadedFileIds?: string[] };
    this.setData({
      audioReady: detail.ready !== false,
      newAudioIds: detail.uploadedFileIds || [],
    });
  },
  onLocationChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { snapshot: LocationSnapshot | null };
    this.setData({
      location: detail.snapshot,
      locationTouched: true,
      clearLocation: false,
    });
  },

  buildPayload(): { input: EditCheckinInput; empty: boolean; titleError: string } {
    const input: EditCheckinInput = {};
    let touched = false;
    const nextTitle = this.data.diaryTitle.trim();
    const titleError = validateCheckinTitle(nextTitle);
    if (!titleError && nextTitle !== (this.data.record?.title || '').trim()) {
      input.title = nextTitle;
      touched = true;
    } else if (!titleError && !(this.data.record?.title || '').trim()) {
      // 旧记录无标题：保存时必须带上
      input.title = nextTitle;
      touched = true;
    }
    if (this.data.text !== (this.data.record?.text || '')) {
      input.text = this.data.text.trim() ? this.data.text : null;
      touched = true;
    }
    const newFiles = [
      ...this.data.newAttachmentIds,
      ...this.data.newVideoIds,
      ...this.data.newAudioIds,
    ];
    const originalFiles = this.data.record?.fileIds || [];
    const removed = new Set(this.data.removedFileIds);
    const retainedFiles = originalFiles.filter(id => !removed.has(id));
    if (retainedFiles.length !== originalFiles.length || newFiles.length) {
      input.fileIds = [...new Set([...retainedFiles, ...newFiles])];
      if (newFiles.length) input.batchId = this.data.batchId;
      touched = true;
    }
    if (this.data.clearLocation) {
      input.location = null;
      touched = true;
    } else if (this.data.locationTouched && this.data.location) {
      const location = this.data.location;
      input.location = {
        latitude: location.latitude,
        longitude: location.longitude,
        source: location.source,
        name: location.name,
        address: location.address,
        accuracyMeters: location.accuracyMeters,
        capturedAt: location.capturedAt,
      };
      touched = true;
    }
    return { input, empty: !touched, titleError };
  },

  onVoidReason(event: WechatMiniprogram.Input) {
    this.setData({ voidReason: event.detail.value });
  },

  confirmRemove() {
    if (this.data.busy) return;
    if (this.data.canDelete) {
      showModal({
        title: '删除打卡',
        content: '删除后 7 天内可恢复。确认删除？',
        success: ({ confirm }) => {
          if (confirm) void this.runLifecycle('DELETE');
        },
      });
      return;
    }
    if (!this.data.canVoid) return;
    const reasonError = validateVoidReason(this.data.voidReason);
    if (reasonError) {
      this.setData({ notice: reasonError });
      return;
    }
    showModal({
      title: '删除打卡',
      content: '删除后不可恢复。确认删除？',
      success: ({ confirm }) => {
        if (confirm) void this.runLifecycle('VOID');
      },
    });
  },

  async runLifecycle(operation: 'DELETE' | 'VOID') {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (this.committedEdit) {
      this.openSavedRecord();
      return;
    }
    if (this.data.busy || !this.data.id) return;
    this.setData({ busy: true, notice: '' });
    try {
      const previous = pendingOperationInput<{ operation: string; reason?: string }>(`checkin-action:${this.data.id}`);
      const reason = previous?.operation === operation ? previous.reason : operation === 'VOID' ? this.data.voidReason.trim() : undefined;
      const result = await runPendingOperation(`checkin-action:${this.data.id}`, `checkin-${operation.toLowerCase()}`,
        { operation, id: this.data.id, reason },
        (snapshot, key) => snapshot.operation === 'DELETE'
          ? checkinService.remove(snapshot.id, undefined, key)
          : checkinService.void(snapshot.id, snapshot.reason!, key));
      if (!accountPageCurrent(this.accountPage, scope)) return;
      this.committedEdit = true;
      const savedMessage = operation === 'DELETE' ? '已删除打卡' : '已作废打卡';
      tryAfterSuccess(() => this.setData({ saveCompleted: true, savedMessage,
        canEditForm: false, canSave: false, canDelete: false, canVoid: false, notice: savedMessage }));
      const warnings = await runPostSuccess([{ label: '本地记录更新', run: () => {
          return Boolean(checkinRecordStore.appendVersion(
            this.data.id,
            {
              operation,
              versionId: result.versionId,
              at: new Date().toISOString(),
              reason,
              textPreview: this.data.record?.text,
              hasLocation: Boolean(this.data.record?.location),
              fileCount: this.data.record?.fileIds?.length || 0,
            },
            {
              status: result.status,
              versionId: result.versionId,
              deletedAt: result.status === 'DELETED' ? new Date().toISOString() : null,
            }, scope,
          ));
      } }], () => accountPageCurrent(this.accountPage, scope));
      if (!accountPageCurrent(this.accountPage, scope)) return;
      if (warnings.length) {
        tryAfterSuccess(() => this.setData({ notice: `${savedMessage}，本地记录暂未更新，请查看详情` }));
        return;
      }
      tryAfterSuccess(() => showToast({ title: savedMessage, icon: 'success' }));
      this.openSavedRecord();
    } catch (error) {
      if (this.committedEdit) {
        tryAfterSuccess(() => this.setData({ notice: '状态操作已完成，页面更新未完成，请查看详情' }));
        return;
      }
      this.setData({ notice: mapCheckinError(error) });
    } finally {
      this.setData({ busy: false });
      this.syncPendingAction();
    }
  },

  async onSave() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (this.committedEdit) {
      this.openSavedRecord();
      return;
    }
    const recovering = pendingOperationInput<{ operation: string }>(`checkin-action:${this.data.id}`)?.operation === 'EDIT';
    if (this.data.busy || !this.data.id || (!this.data.canEditForm && !recovering)) return;
    if (!recovering && (!this.data.attachmentsReady || !this.data.videoReady || !this.data.audioReady)) {
      this.setData({ notice: '附件或录音仍在上传中' });
      return;
    }
    const previous = pendingOperationInput<{ operation: string; input?: EditCheckinInput }>(`checkin-action:${this.data.id}`);
    if (previous && previous.operation !== 'EDIT') {
      this.setData({ notice: '上次状态操作结果未确认，请先重试原操作' });
      return;
    }
    const { input, empty, titleError } = previous?.input
      ? { input: previous.input, empty: false, titleError: '' }
      : this.buildPayload();
    if (titleError) {
      this.setData({ notice: titleError });
      return;
    }
    if (empty) {
      this.setData({ notice: '请至少修改一项内容，空编辑会被拒绝' });
      return;
    }
    // 仅改其他字段时也带上当前标题，避免服务端沿用空标题
    if (!input.title) input.title = this.data.diaryTitle.trim();
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      if (!accountPageCurrent(this.accountPage, scope)) return;
      const result = await runPendingOperation(`checkin-action:${this.data.id}`, 'checkin-edit',
        { operation: 'EDIT', id: this.data.id, input },
        (snapshot, key) => checkinService.edit(snapshot.id, snapshot.input, key));
      if (!accountPageCurrent(this.accountPage, scope)) return;
      this.committedEdit = true;
      tryAfterSuccess(() => this.setData({ canSave: false, canEditForm: false, saveCompleted: true, savedMessage: '已保存新版本', notice: '已保存新版本' }));
      const warnings = await runPostSuccess([{ label: '本地记录更新', run: () => {
          const nextTitle = input.title || this.data.diaryTitle.trim();
          const nextText = input.text !== undefined ? String(input.text || '') : this.data.record?.text || '';
          const nextFiles = input.fileIds || this.data.record?.fileIds || [];
          const nextLocation: LocationSnapshot | null = input.location === undefined
            ? this.data.record?.location || null
            : input.location === null ? null : {
              ...input.location, name: input.location.name ?? null,
              address: input.location.address ?? null, accuracyMeters: input.location.accuracyMeters ?? null,
            };
          return Boolean(checkinRecordStore.appendVersion(
            this.data.id,
            {
              operation: 'EDIT',
              versionId: result.versionId,
              at: new Date().toISOString(),
              textPreview: nextText,
              hasLocation: Boolean(nextLocation),
              fileCount: nextFiles.length,
            },
            {
              status: result.status,
              versionId: result.versionId,
              title: nextTitle,
              text: nextText,
              fileIds: nextFiles,
              location: nextLocation,
            }, scope,
          ));
      } }], () => accountPageCurrent(this.accountPage, scope));
      if (!accountPageCurrent(this.accountPage, scope)) return;
      if (warnings.length) {
        tryAfterSuccess(() => this.setData({ notice: '已保存新版本，本地记录暂未更新，请查看详情' }));
        return;
      }
      tryAfterSuccess(() => showToast({ title: '已保存新版本', icon: 'success' }));
      this.openSavedRecord();
    } catch (error) {
      if (this.committedEdit) {
        tryAfterSuccess(() => this.setData({ notice: '已保存新版本，页面更新未完成，请查看详情' }));
        return;
      }
      this.setData({ notice: mapCheckinError(error) });
    } finally {
      this.setData({ busy: false });
      this.syncPendingAction();
    }
  },

  openSavedRecord() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    navigateAfterSuccess(fail => wx.redirectTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(this.data.id)}`, fail }),
      () => this.setData({ notice: `${this.data.savedMessage || '操作已完成'}，跳转未完成，请返回详情查看` }),
      () => accountPageCurrent(this.accountPage, scope));
  },
});
