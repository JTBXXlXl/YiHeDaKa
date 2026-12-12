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
import { checkinHistoryService } from '../../services/checkin-history';
import { AppError } from '../../services/http';
import { LocationSnapshot } from '../../services/locations';
import { authStore } from '../../stores/auth';
import { newIdempotencyKey } from '../../utils/idempotency';
import { newUuid } from '../../utils/uuid';
import { ROUTES } from '../../constants/routes';
import { harvestSubscribeQuota } from '../../services/reminders';

Page({
  data: {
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
    clearText: false,
    clearFiles: false,
    clearLocation: false,
    batchId: '',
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
    idempotencyKey: '',
    showRecorder: false,
    showVideo: false,
    pickImageSignal: 0,
    pickFileSignal: 0,
  },

  onLoad(options: { id?: string }) {
    this.setData({ id: options.id || '' });
    void this.bootstrap();
  },

  async bootstrap() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少记录 ID' });
      return;
    }
    let record = checkinRecordStore.load(this.data.id);
    const userId = authStore.getState().user?.id;
    try {
      const detail = await checkinHistoryService.detail(this.data.id);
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
        checkinRecordStore.save(record);
      } else {
        record = {
          ...record,
          isOwner: detail.userId === userId,
          title: diaryTitle || record.title,
          text: detail.version.contentText || record.text || '',
          status: detail.status as CheckinLocalRecord['status'],
          submittedAt: detail.submittedAt,
          deletedAt: detail.deletedAt,
          versionId: detail.version.id,
          fileIds: detail.version.files.map((file) => file.id),
        };
        checkinRecordStore.save(record);
      }
    } catch {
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
      record = {
        ...record,
        isActivityOwner: activity.ownerId === userId,
      };
      checkinRecordStore.save(record);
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
        canSave: canEditForm,
        showRecorder: false,
        showVideo: false,
        pickImageSignal: 0,
        pickFileSignal: 0,
      });
    } catch (error) {
      this.setData({
        loading: false,
        error: error instanceof AppError ? error.message : '加载活动失败',
      });
    }
  },

  onTitleInput(event: WechatMiniprogram.Input) {
    this.setData({ diaryTitle: event.detail.value, idempotencyKey: '' });
  },

  onTextInput(event: WechatMiniprogram.Input) {
    this.setData({ text: event.detail.value, clearText: false, idempotencyKey: '' });
  },
  onClearText(event: WechatMiniprogram.SwitchChange) {
    this.setData({ clearText: Boolean(event.detail.value) });
  },
  onClearFiles(event: WechatMiniprogram.SwitchChange) {
    this.setData({ clearFiles: Boolean(event.detail.value) });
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
      wx.showToast({ title: '暂时无法录音', icon: 'none' });
      return;
    }
    this.setData({ showRecorder: !this.data.showRecorder });
  },

  toggleVideo() {
    if (this.data.busy || !this.data.videoEnabled) return;
    this.setData({ showVideo: !this.data.showVideo });
  },

  onAttachmentChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean; uploadedFileIds?: string[] };
    this.setData({
      attachmentsReady: detail.ready,
      newAttachmentIds: detail.uploadedFileIds || [],
      clearFiles: false,
      idempotencyKey: '',
    });
  },
  onVideoChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready: boolean; uploadedFileIds?: string[] };
    this.setData({
      videoReady: detail.ready,
      newVideoIds: detail.uploadedFileIds || [],
      clearFiles: false,
      idempotencyKey: '',
    });
  },
  onAudioChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready?: boolean; uploadedFileIds?: string[] };
    this.setData({
      audioReady: detail.ready !== false,
      newAudioIds: detail.uploadedFileIds || [],
      clearFiles: false,
      idempotencyKey: '',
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
    if (this.data.clearText) {
      input.text = null;
      touched = true;
    } else if (this.data.text !== (this.data.record?.text || '')) {
      input.text = this.data.text;
      touched = true;
    }
    const newFiles = [
      ...this.data.newAttachmentIds,
      ...this.data.newVideoIds,
      ...this.data.newAudioIds,
    ];
    if (this.data.clearFiles) {
      input.fileIds = [];
      touched = true;
    } else if (newFiles.length) {
      input.fileIds = newFiles;
      input.batchId = this.data.batchId;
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
      wx.showModal({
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
    wx.showModal({
      title: '删除打卡',
      content: '删除后不可恢复。确认删除？',
      success: ({ confirm }) => {
        if (confirm) void this.runLifecycle('VOID');
      },
    });
  },

  async runLifecycle(operation: 'DELETE' | 'VOID') {
    if (this.data.busy || !this.data.id) return;
    this.setData({ busy: true, notice: '' });
    try {
      const key = await newIdempotencyKey(`checkin-${operation.toLowerCase()}`);
      const result =
        operation === 'DELETE'
          ? await checkinService.remove(this.data.id, undefined, key)
          : await checkinService.void(this.data.id, this.data.voidReason.trim(), key);
      checkinRecordStore.appendVersion(
        this.data.id,
        {
          operation,
          versionId: result.versionId,
          at: new Date().toISOString(),
          reason: operation === 'VOID' ? this.data.voidReason.trim() : undefined,
          textPreview: this.data.record?.text,
          hasLocation: Boolean(this.data.record?.location),
          fileCount: this.data.record?.fileIds?.length || 0,
        },
        {
          status: result.status,
          versionId: result.versionId,
          deletedAt: result.status === 'DELETED' ? new Date().toISOString() : null,
        },
      );
      wx.showToast({
        title: '已删除',
        icon: 'success',
      });
      wx.redirectTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(this.data.id)}` });
    } catch (error) {
      this.setData({ notice: mapCheckinError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  async onSave() {
    if (this.data.busy || !this.data.id || !this.data.canEditForm) return;
    if (!this.data.attachmentsReady || !this.data.videoReady || !this.data.audioReady) {
      this.setData({ notice: '附件或录音仍在上传中' });
      return;
    }
    const { input, empty, titleError } = this.buildPayload();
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
      let key = this.data.idempotencyKey;
      if (!key) {
        key = await newIdempotencyKey('checkin-edit');
        this.setData({ idempotencyKey: key });
      }
      const result = await checkinService.edit(this.data.id, input, key);
      const nextTitle = input.title || this.data.diaryTitle.trim();
      const nextText = this.data.clearText
        ? ''
        : input.text !== undefined
          ? String(input.text || '')
          : this.data.record?.text || '';
      const nextFiles = this.data.clearFiles
        ? []
        : input.fileIds || this.data.record?.fileIds || [];
      const nextLocation = this.data.clearLocation
        ? null
        : this.data.locationTouched
          ? this.data.location
          : this.data.record?.location || null;
      checkinRecordStore.appendVersion(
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
        },
      );
      wx.showToast({ title: '已保存新版本', icon: 'success' });
      wx.redirectTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(this.data.id)}` });
    } catch (error) {
      const network =
        error instanceof AppError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR');
      if (
        !network &&
        error instanceof AppError &&
        (error.code === 'CONFLICT' || error.code === 'VALIDATION_FAILED')
      ) {
        this.setData({ idempotencyKey: '' });
      }
      this.setData({ notice: mapCheckinError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
