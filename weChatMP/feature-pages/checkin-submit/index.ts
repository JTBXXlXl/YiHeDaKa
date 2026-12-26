import { showToast } from '../../utils/ui-overlay';
import { captureAccountCacheScope } from '../../utils/account-cache';
import { runPostSuccess, tryAfterSuccess } from '../../utils/post-success';
import { bindAccountPage, accountPageCurrent, type AccountPage } from '../../utils/account-page';
import { activityService, Activity } from '../../services/activities';
import {
  audioCopy,
  checkinDraftStore,
  checkinRecordStore,
  checkinService,
  checkinSuccessCopy,
  DEFAULT_AUDIO_MAX_MS,
  DEFAULT_AUDIO_MIN_MS,
  mapCheckinError,
  readContentRule,
  readLastCheckinTargetDate,
  summarizeCheckinRules,
  validateCheckinDraft,
  writeLastCheckinTargetDate,
  type CheckinStatus,
} from '../../services/checkins';
// title helpers used via validateCheckinDraft
import { AppError } from '../../services/http';
import { LocationSnapshot } from '../../services/locations';
import { newIdempotencyKey } from '../../utils/idempotency';
import { newUuid } from '../../utils/uuid';
import { ROUTES } from '../../constants/routes';
import { harvestSubscribeQuota, mapReminderError, reminderCopy, requestSubscribeAndReport } from '../../services/reminders';

Page({
  committedCheckin: false,
  accountPage: null as AccountPage | null,
  audioDirty: false,
  data: {
    activityId: '',
    dateText: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    submitted: false,
    activity: {} as Activity,
    ruleLines: [] as string[],
    textEnabled: false,
    textRequired: false,
    textMaxLength: 5000,
    imageEnabled: false,
    fileEnabled: false,
    videoEnabled: false,
    videoRequired: false,
    audioEnabled: false,
    audioRequired: false,
    audioMinMs: DEFAULT_AUDIO_MIN_MS,
    audioMaxMs: DEFAULT_AUDIO_MAX_MS,
    audioMaxCount: 3,
    locationEnabled: false,
    locationRequired: false,
    imageMaxCount: 9,
    fileMaxCount: 5,
    diaryTitle: '',
    viewOthersHint: '',
    text: '',
    batchId: '',
    attachmentSummary: '',
    attachmentsReady: true,
    videoReady: true,
    audioReady: true,
    attachmentFileIds: [] as string[],
    videoFileIds: [] as string[],
    audioFileIds: [] as string[],
    imageCount: 0,
    fileCount: 0,
    videoCount: 0,
    audioCount: 0,
    audioDurationMs: 0,
    location: null as LocationSnapshot | null,
    canSubmit: false,
    readyHint: '请按规则填写内容',
    resultId: '',
    resultStatus: '',
    resultDate: '',
    resultTitle: '',
    resultSubtitle: '',
    subscribeCta: reminderCopy.subscribeCta,
    reminderSubscribing: false,
    idempotencyKey: '',
    audioPhase: '',
    importedAudioPath: '',
    importedAudioDurationMs: 0,
    showRecorder: false,
    showVideo: false,
    pickImageSignal: 0,
    pickFileSignal: 0,
    attachmentItems: [] as Array<{
      localId: string;
      category: string;
      originalName: string;
      sizeLabel: string;
      status: string;
      statusLabel: string;
      tempPath: string;
    }>,
    videoPreview: null as null | {
      localId: string;
      originalName: string;
      sizeLabel: string;
      status: string;
      statusLabel: string;
      tempPath: string;
      thumbPath: string;
    },
    audioPreview: {
      visible: false,
      sub: '',
    },
    audioItems: [] as Array<{
      localId: string;
      fileId: string;
      durationLabel: string;
    }>,
  },

  onLoad(options: { activityId?: string; id?: string }) {
    this.accountPage = bindAccountPage(this, {
      activity: null, diaryTitle: '', text: '', location: null,
      attachmentFileIds: [], videoFileIds: [], audioFileIds: [], attachmentItems: [], audioItems: [], attachmentSummary: '',
      videoPreview: null, audioPreview: { visible: false, sub: '' }, importedAudioPath: '',
      showRecorder: false, showVideo: false, batchId: '', resultId: '', resultDate: '',
      canSubmit: false, submitted: false, idempotencyKey: '', loading: false, busy: false,
      error: '登录身份已变更，请重新进入页面',
    });
    const activityId = options.activityId || options.id || '';
    const now = new Date();
    this.setData({
      activityId,
      dateText: `${now.getMonth() + 1}月${now.getDate()}日`,
    });
    void this.bootstrap();
  },

  onUnload() {
    this.accountPage?.dispose();
    this.clearLeaveGuard();
  },

  syncLeaveGuard() {
    if (typeof wx === 'undefined') return;
    if (this.audioDirty && !this.data.submitted) {
      try {
        wx.enableAlertBeforeUnload({ message: audioCopy.leaveConfirm });
      } catch {
        // older base library
      }
      return;
    }
    this.clearLeaveGuard();
  },

  clearLeaveGuard() {
    if (typeof wx === 'undefined') return;
    try {
      wx.disableAlertBeforeUnload({});
    } catch {
      // ignore
    }
  },

  reload() {
    void this.bootstrap();
  },

  async bootstrap() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (!this.data.activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const [activity, batchId] = await Promise.all([
        activityService.get(this.data.activityId),
        this.data.batchId ? Promise.resolve(this.data.batchId) : newUuid(),
      ]);
      if (!accountPageCurrent(this.accountPage, scope)) return;
      const content = readContentRule(activity);
      const draft = checkinDraftStore.load(this.data.activityId, scope);
      const audioEnabled = Boolean(content.audio?.enabled);
      this.setData({
        activity,
        batchId,
        ruleLines: summarizeCheckinRules(activity),
        textEnabled: content.text.enabled,
        textRequired: Boolean(content.text.required),
        textMaxLength: content.text.maxLength || 5000,
        imageEnabled: content.image.enabled,
        fileEnabled: content.file.enabled,
        videoEnabled: Boolean(content.video?.enabled),
        videoRequired: Boolean(content.video?.required),
        audioEnabled,
        audioRequired: Boolean(content.audio?.required),
        audioMinMs: content.audio?.minDurationMs ?? DEFAULT_AUDIO_MIN_MS,
        audioMaxMs: content.audio?.maxDurationMs ?? DEFAULT_AUDIO_MAX_MS,
        audioMaxCount: content.audio?.maxCount ?? 1,
        // TEMP 2026-11-19：暂时关闭定位打卡（原：Boolean(content.location?.enabled/required)）
        locationEnabled: false,
        locationRequired: false,
        imageMaxCount: content.image.maxCount || 9,
        fileMaxCount: content.file.maxCount || 5,
        diaryTitle: draft?.title || '',
        // viewOthersHint:
        //   activity.groupId && activity.rules?.allowViewOthers
        //     ? '开启后，本圈有效成员可在动态中看到你的打卡'
        //     : '',
        text: draft?.text || '',
        attachmentSummary: '',
        attachmentsReady: true,
        videoReady: true,
        audioReady: !audioEnabled || !content.audio?.required,
        showRecorder: Boolean(content.audio?.required),
        showVideo: Boolean(content.video?.required),
        pickImageSignal: 0,
        pickFileSignal: 0,
        error: '',
      });
      this.refreshReady();
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  refreshReady() {
    const fileIds = [
      ...this.data.attachmentFileIds,
      ...this.data.videoFileIds,
      ...this.data.audioFileIds,
    ];
    const check = validateCheckinDraft({
      activity: this.data.activity,
      title: this.data.diaryTitle,
      text: this.data.text,
      fileIds,
      imageCount: this.data.imageCount,
      fileCount: this.data.fileCount,
      videoCount: this.data.videoCount,
      attachmentsReady: this.data.attachmentsReady,
      videoReady: this.data.videoReady,
      location: this.data.location,
      locationEnabled: this.data.locationEnabled,
      locationRequired: this.data.locationRequired,
      audioCount: this.data.audioCount,
      audioReady: this.data.audioReady,
      audioDurationMs: this.data.audioDurationMs,
      bookId: null,
      bookRequired: false,
    });
    this.setData({
      canSubmit: check.ready && !this.data.submitted,
      readyHint: check.ready ? '' : check.reason,
    });
  },

  onTitleInput(event: WechatMiniprogram.Input) {
    this.setData({ diaryTitle: event.detail.value, idempotencyKey: '' });
    this.refreshReady();
  },

  onTextInput(event: WechatMiniprogram.Input) {
    this.setData({ text: event.detail.value, idempotencyKey: '' });
    this.refreshReady();
  },

  saveDraft() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (this.data.busy || this.data.submitted || !this.data.activityId) return;
    const saved = checkinDraftStore.save({
      activityId: this.data.activityId,
      title: this.data.diaryTitle,
      text: this.data.text,
      updatedAt: new Date().toISOString(),
    }, scope);
    if (saved) showToast({ title: '草稿已保存', icon: 'success' });
  },

  pickImage() {
    if (this.data.busy || this.data.submitted || !this.data.imageEnabled) return;
    this.setData({ pickImageSignal: this.data.pickImageSignal + 1 });
  },

  pickFile() {
    if (this.data.busy || this.data.submitted || !this.data.fileEnabled) return;
    this.setData({ pickFileSignal: this.data.pickFileSignal + 1 });
  },

  toggleRecorder() {
    if (this.data.busy || this.data.submitted || !this.data.audioEnabled) return;
    if (!this.data.activityId) {
      showToast({ title: '暂时无法录音', icon: 'none' });
      return;
    }
    this.setData({ showRecorder: !this.data.showRecorder });
  },

  toggleVideo() {
    if (this.data.busy || this.data.submitted || !this.data.videoEnabled) return;
    this.setData({ showVideo: !this.data.showVideo });
  },

  onAttachmentChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      summary?: string;
      uploadedFileIds?: string[];
      items?: Array<{
        localId: string;
        category: string;
        originalName: string;
        sizeLabel?: string;
        status: string;
        statusLabel?: string;
        tempPath?: string;
      }>;
    };
    const items = detail.items || [];
    this.setData({
      attachmentSummary: detail.summary || '',
      attachmentsReady: detail.ready,
      attachmentFileIds: detail.uploadedFileIds || [],
      imageCount: items.filter((item) => item.category === 'IMAGE' && item.status !== 'canceled').length,
      fileCount: items.filter(
        (item) => (item.category === 'DOCUMENT' || item.category === 'ARCHIVE') && item.status !== 'canceled',
      ).length,
      attachmentItems: items.map((item) => ({
        localId: item.localId,
        category: item.category,
        originalName: item.originalName,
        sizeLabel: item.sizeLabel || '',
        status: item.status,
        statusLabel: item.statusLabel || item.status,
        tempPath: item.tempPath || '',
      })),
    });
    this.refreshReady();
  },

  onVideoChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      uploadedFileIds?: string[];
      item: {
        localId: string;
        originalName: string;
        sizeLabel?: string;
        status: string;
        statusLabel?: string;
        tempPath?: string;
        thumbPath?: string;
      } | null;
    };
    const item = detail.item;
    this.setData({
      videoReady: detail.ready,
      videoFileIds: detail.uploadedFileIds || [],
      videoCount: item && item.status !== 'canceled' ? 1 : 0,
      videoPreview:
        item && item.status !== 'canceled'
          ? {
              localId: item.localId,
              originalName: item.originalName,
              sizeLabel: item.sizeLabel || '',
              status: item.status,
              statusLabel: item.statusLabel || item.status,
              tempPath: item.tempPath || '',
              thumbPath: item.thumbPath || '',
            }
          : null,
    });
    this.refreshReady();
  },

  onAudioChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      uploadedFileIds?: string[];
      uploadedItems?: Array<{
        localId: string;
        fileId: string;
        durationMs?: number;
        durationLabel?: string;
      }>;
      durationMs?: number;
      durationLabel?: string;
      hasUnsaved?: boolean;
      hasAudio?: boolean;
      phase?: string;
    };
    const uploadedIds = detail.uploadedFileIds || [];
    this.audioDirty = Boolean(detail.hasUnsaved) || uploadedIds.length > 0;
    const phase = detail.phase || '';
    const durationLabel = detail.durationLabel || '';
    const count = uploadedIds.length;
    let sub = count ? `已上传 ${count} 段 · 点击可再录` : '点击可继续录制或上传';
    if (phase === 'recording') sub = '录音中…';
    else if (phase === 'uploading') sub = '上传中…';
    else if (phase === 'uploaded') sub = count > 1 ? `已上传 ${count} 段` : durationLabel ? `已上传 · ${durationLabel}` : '已上传';
    else if (phase === 'recorded') sub = durationLabel ? `待上传 · ${durationLabel}` : '待上传';
    else if (phase === 'upload_failed' || phase === 'record_failed') sub = '上传失败，点击重试';
    const audioItems = (detail.uploadedItems || []).map((item) => ({
      localId: item.localId,
      fileId: item.fileId,
      durationLabel: item.durationLabel || '',
    }));
    this.setData({
      audioReady: detail.ready,
      audioFileIds: uploadedIds,
      audioCount: count,
      audioDurationMs: detail.durationMs || 0,
      audioPhase: phase,
      audioItems,
      audioPreview: {
        visible: Boolean(detail.hasAudio) || count > 0,
        sub,
      },
      idempotencyKey: '',
    });
    this.syncLeaveGuard();
    this.refreshReady();
  },

  onLocationChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { snapshot: LocationSnapshot | null };
    this.setData({ location: detail.snapshot });
    this.refreshReady();
  },

  async onSubmit() {
    const scope = this.accountPage ? this.accountPage.scope : captureAccountCacheScope();
    if (!accountPageCurrent(this.accountPage, scope)) return;
    if (this.committedCheckin || this.data.busy || this.data.submitted || !this.data.canSubmit) return;
    this.refreshReady();
    if (!this.data.canSubmit) return;
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      if (!accountPageCurrent(this.accountPage, scope)) return;
      let key = this.data.idempotencyKey;
      if (!key) {
        key = await newIdempotencyKey('checkin');
        if (!accountPageCurrent(this.accountPage, scope)) return;
        this.setData({ idempotencyKey: key });
      }
      const fileIds = [
        ...this.data.attachmentFileIds,
        ...this.data.videoFileIds,
        ...this.data.audioFileIds,
      ];
      const location = this.data.location;
      const result = await checkinService.create(
        {
          activityId: this.data.activityId,
          title: this.data.diaryTitle.trim(),
          text: this.data.text.trim() || undefined,
          fileIds: fileIds.length ? fileIds : undefined,
          batchId: fileIds.length ? this.data.batchId : undefined,
          location: location
            ? {
                latitude: location.latitude,
                longitude: location.longitude,
                source: location.source,
                name: location.name,
                address: location.address,
                accuracyMeters: location.accuracyMeters,
                capturedAt: location.capturedAt,
              }
            : undefined,
        },
        key,
      );
      if (!accountPageCurrent(this.accountPage, scope)) return;
      this.committedCheckin = true;
      this.audioDirty = false;
      tryAfterSuccess(() => this.setData({ submitted: true, canSubmit: false,
        resultId: result.id, resultStatus: result.status, resultDate: result.targetDate,
        resultTitle: '打卡已提交', resultSubtitle: '记录已保存', notice: '' }));
      let isRepeatSameDay = false;
      const warnings = await runPostSuccess([
        { label: '本地草稿清理', run: () => checkinDraftStore.clear(this.data.activityId, scope) },
        { label: '本地记录更新', run: () => {
          const userId = scope?.userId;
          return checkinRecordStore.save({
            id: result.id,
            activityId: this.data.activityId,
            activityTitle: this.data.activity.title,
            versionId: result.versionId,
            status: (result.status || 'VALID') as CheckinStatus,
            submittedAt: result.submittedAt,
            deletedAt: null,
            isOwner: true,
            isActivityOwner: this.data.activity.ownerId
              ? this.data.activity.ownerId === userId
              : Boolean(this.data.activity.capabilities.canManage),
            title: this.data.diaryTitle.trim(),
            text: this.data.text.trim(),
            location: this.data.location,
            fileIds,
            versions: [
              {
                operation: 'SUBMIT',
                versionId: result.versionId,
                at: result.submittedAt || new Date().toISOString(),
                textPreview: this.data.text.trim(),
                hasLocation: Boolean(this.data.location),
                fileCount: fileIds.length,
              },
            ],
            updatedAt: new Date().toISOString(),
          }, scope);
        } },
        { label: '本地打卡日期更新', run: () => {
          const priorTarget = readLastCheckinTargetDate(this.data.activityId, scope);
          isRepeatSameDay = Boolean(priorTarget && priorTarget === result.targetDate);
          return writeLastCheckinTargetDate(this.data.activityId, result.targetDate, scope);
        } },
        { label: '离开提示清理', run: () => this.clearLeaveGuard() },
        { label: '成功页面更新', run: () => {
          const copy = checkinSuccessCopy({
            bookTitle: null,
            hasAudio: this.data.audioCount > 0,
            isRepeatSameDay,
          });

          this.setData({
            submitted: true,
            canSubmit: false,
            resultId: result.id,
            resultStatus: result.status,
            resultDate: result.targetDate,
            resultTitle: copy.title,
            resultSubtitle: copy.subtitle,
            notice: '',
            readyHint: copy.subtitle,
          });
          showToast({ title: copy.title, icon: 'success' });
        } },
      ], () => accountPageCurrent(this.accountPage, scope));
      if (warnings.length && accountPageCurrent(this.accountPage, scope)) {
        tryAfterSuccess(() => this.setData({ notice: `打卡已提交，${warnings.join('、')}未完成，请查看记录确认` }));
      }
    } catch (error) {
      if (this.committedCheckin) {
        tryAfterSuccess(() => this.setData({ notice: '打卡已提交，页面更新未完成，请查看记录确认' }));
        return;
      }
      const network =
        error instanceof AppError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR');
      const resetKeyCodes = [
        'CONFLICT',
        'CHECKIN_DAILY_LIMIT_REACHED',
        'VALIDATION_FAILED',
        'AUDIO_REQUIRED',
        'AUDIO_DURATION_OUT_OF_RANGE',
        'AUDIO_FILE_INVALID',
      ];
      if (!network && error instanceof AppError && resetKeyCodes.includes(String(error.code))) {
        this.setData({ idempotencyKey: '' });
      }
      this.setData({
        notice: mapCheckinError(error, {
          minDurationMs: this.data.audioMinMs,
          maxDurationMs: this.data.audioMaxMs,
        }),
      });
      this.refreshReady();
    } finally {
      this.setData({ busy: false });
    }
  },

  async onSubscribeReminder() {
    if (this.data.reminderSubscribing) return;
    this.setData({ reminderSubscribing: true, notice: '' });
    try {
      const result = await requestSubscribeAndReport();
      this.setData({ notice: result.message });
      showToast({ title: result.message, icon: 'none' });
    } catch (error) {
      const message = mapReminderError(error);
      this.setData({ notice: message });
      showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ reminderSubscribing: false });
    }
  },

  openResultDetail() {
    if (!this.data.resultId) return;
    wx.redirectTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(this.data.resultId)}` });
  },
});
