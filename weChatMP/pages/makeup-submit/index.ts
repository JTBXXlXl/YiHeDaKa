import { activityService, Activity } from '../../services/activities';
import {
  checkinRecordStore,
  readContentRule,
  summarizeCheckinRules,
  validateCheckinDraft,
} from '../../services/checkins';
import { AppError } from '../../services/http';
import { LocationSnapshot } from '../../services/locations';
import {
  canSubmitMakeup,
  makeupService,
  mapMakeupError,
  type MakeupRequest,
} from '../../services/makeup';
import { newIdempotencyKey } from '../../utils/idempotency';
import { newUuid } from '../../utils/uuid';
import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';
import { harvestSubscribeQuota } from '../../services/reminders';

Page({
  data: {
    requestId: '',
    activityId: '',
    targetDate: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    submitted: false,
    activity: {} as Activity,
    request: {} as MakeupRequest,
    ruleLines: [] as string[],
    textEnabled: false,
    textRequired: false,
    textMaxLength: 5000,
    diaryTitle: '',
    imageEnabled: false,
    fileEnabled: false,
    videoEnabled: false,
    videoRequired: false,
    locationEnabled: false,
    locationRequired: false,
    imageMaxCount: 9,
    fileMaxCount: 5,
    text: '',
    batchId: '',
    attachmentsReady: true,
    videoReady: true,
    attachmentFileIds: [] as string[],
    videoFileIds: [] as string[],
    imageCount: 0,
    fileCount: 0,
    videoCount: 0,
    location: null as LocationSnapshot | null,
    canSubmit: false,
    readyHint: '请按规则填写内容',
    resultId: '',
    resultDate: '',
    resultSubmittedAt: '',
    idempotencyKey: '',
  },

  onLoad(options: { requestId?: string; activityId?: string }) {
    this.setData({
      requestId: options.requestId || '',
      activityId: options.activityId || '',
    });
    void this.bootstrap();
  },

  reload() {
    void this.bootstrap();
  },

  async bootstrap() {
    if (!this.data.requestId || !this.data.activityId) {
      this.setData({ loading: false, error: '缺少补卡申请或活动 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const [activity, mine, batchId] = await Promise.all([
        activityService.get(this.data.activityId),
        makeupService.listMine({ page: 1, pageSize: 100 }),
        this.data.batchId ? Promise.resolve(this.data.batchId) : newUuid(),
      ]);
      const request = mine.items.find((item) => item.id === this.data.requestId);
      if (!request) {
        this.setData({ error: '未找到该补卡申请，或已无权查看' });
        return;
      }
      if (!canSubmitMakeup(request.status)) {
        this.setData({
          error: `当前状态不可补交（${request.status}）`,
          request,
          targetDate: request.targetDate,
        });
        return;
      }
      const content = readContentRule(activity);
      this.setData({
        activity,
        request,
        targetDate: request.targetDate,
        batchId,
        ruleLines: summarizeCheckinRules(activity),
        textEnabled: content.text.enabled,
        textRequired: Boolean(content.text.required),
        textMaxLength: content.text.maxLength || 5000,
        imageEnabled: content.image.enabled,
        fileEnabled: content.file.enabled,
        videoEnabled: Boolean(content.video?.enabled),
        videoRequired: Boolean(content.video?.required),
        // TEMP 2026-11-19：暂时关闭定位打卡（原：Boolean(content.location?.enabled/required)）
        locationEnabled: false,
        locationRequired: false,
        imageMaxCount: content.image.maxCount || 9,
        fileMaxCount: content.file.maxCount || 5,
      });
      this.refreshReady();
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? mapMakeupError(error) : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  refreshReady() {
    const draftInput = {
      activity: this.data.activity,
      title: this.data.diaryTitle,
      text: this.data.text,
      fileIds: [...this.data.attachmentFileIds, ...this.data.videoFileIds],
      imageCount: this.data.imageCount,
      fileCount: this.data.fileCount,
      videoCount: this.data.videoCount,
      attachmentsReady: this.data.attachmentsReady,
      videoReady: this.data.videoReady,
      location: this.data.location,
      locationEnabled: this.data.locationEnabled,
      locationRequired: this.data.locationRequired,
    };
    const check = validateCheckinDraft(draftInput);
    // Makeup can also target ENDED activities; reuse checkin content rules but relax status gate.
    let ready = check.ready;
    let reason = check.reason;
    if (!ready && reason === '活动未发布' && this.data.activity.status === 'ENDED') {
      const endedCheck = validateCheckinDraft({
        ...draftInput,
        activity: { ...this.data.activity, status: 'PUBLISHED' },
      });
      ready = endedCheck.ready;
      reason = endedCheck.reason;
    }
    this.setData({
      canSubmit: ready && !this.data.submitted && canSubmitMakeup(this.data.request.status),
      readyHint: ready ? '内容已就绪，可提交补卡' : reason,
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

  onAttachmentChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      uploadedFileIds?: string[];
      items?: Array<{ category: string; status: string }>;
    };
    const items = detail.items || [];
    this.setData({
      attachmentsReady: detail.ready,
      attachmentFileIds: detail.uploadedFileIds || [],
      imageCount: items.filter((item) => item.category === 'IMAGE' && item.status !== 'canceled').length,
      fileCount: items.filter(
        (item) =>
          (item.category === 'DOCUMENT' || item.category === 'ARCHIVE') && item.status !== 'canceled',
      ).length,
    });
    this.refreshReady();
  },

  onVideoChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as {
      ready: boolean;
      uploadedFileIds?: string[];
      item: { status: string } | null;
    };
    this.setData({
      videoReady: detail.ready,
      videoFileIds: detail.uploadedFileIds || [],
      videoCount: detail.item && detail.item.status !== 'canceled' ? 1 : 0,
    });
    this.refreshReady();
  },

  onLocationChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { snapshot: LocationSnapshot | null };
    this.setData({ location: detail.snapshot });
    this.refreshReady();
  },

  async onSubmit() {
    if (this.data.busy || this.data.submitted || !this.data.canSubmit) return;
    this.refreshReady();
    if (!this.data.canSubmit) return;
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      let key = this.data.idempotencyKey;
      if (!key) {
        key = await newIdempotencyKey('makeup-sub');
        this.setData({ idempotencyKey: key });
      }
      const fileIds = [...this.data.attachmentFileIds, ...this.data.videoFileIds];
      const location = this.data.location;
      const result = await makeupService.submit(
        this.data.requestId,
        {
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
      const userId = authStore.getState().user?.id;
      checkinRecordStore.save({
        id: result.submissionId,
        activityId: this.data.activityId,
        activityTitle: this.data.activity.title,
        title: this.data.diaryTitle.trim(),
        versionId: result.versionId,
        status: 'VALID',
        submittedAt: result.actualSubmittedAt,
        deletedAt: null,
        isOwner: true,
        isActivityOwner: this.data.activity.ownerId
          ? this.data.activity.ownerId === userId
          : Boolean(this.data.activity.capabilities.canManage),
        text: this.data.text.trim(),
        location: this.data.location,
        fileIds,
        versions: [
          {
            operation: 'SUBMIT',
            versionId: result.versionId,
            at: result.actualSubmittedAt || new Date().toISOString(),
            textPreview: this.data.text.trim(),
            hasLocation: Boolean(this.data.location),
            fileCount: fileIds.length,
          },
        ],
        updatedAt: new Date().toISOString(),
      });
      this.setData({
        submitted: true,
        canSubmit: false,
        resultId: result.submissionId,
        resultDate: result.targetDate,
        resultSubmittedAt: result.actualSubmittedAt,
        readyHint: '补卡成功',
        request: { ...this.data.request, status: 'COMPLETED' },
      });
      wx.showToast({ title: '补卡成功', icon: 'success' });
      setTimeout(() => {
        wx.redirectTo({
          url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(result.submissionId)}`,
        });
      }, 400);
    } catch (error) {
      const network =
        error instanceof AppError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR');
      if (
        !network &&
        error instanceof AppError &&
        (error.code === 'CONFLICT' ||
          error.code === 'MAKEUP_WINDOW_EXPIRED' ||
          error.code === 'MAKEUP_QUOTA_EXCEEDED' ||
          error.code === 'CHECKIN_DAILY_LIMIT_REACHED' ||
          error.code === 'VALIDATION_FAILED')
      ) {
        this.setData({ idempotencyKey: '' });
      }
      this.setData({ notice: mapMakeupError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
