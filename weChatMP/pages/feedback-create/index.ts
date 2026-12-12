import { ROUTES } from '../../constants/routes';
import {
  FEEDBACK_CATEGORIES,
  buildFeedbackClientContext,
  feedbackCopy,
  feedbackService,
  mapFeedbackError,
  uploadFeedbackImage,
  validateCreateFeedbackInput,
  type FeedbackCategory,
} from '../../services/feedback';
import { uploadService } from '../../services/uploads';
import { newIdempotencyKey } from '../../utils/idempotency';

interface ShotItem {
  localId: string;
  path: string;
  fileId: string;
  sessionId: string;
  uploading: boolean;
  error: string;
}

Page({
  data: {
    title: feedbackCopy.createTitle as string,
    slaHint: feedbackCopy.slaHint as string,
    phoneHint: feedbackCopy.phoneHint as string,
    attachHint: feedbackCopy.attachHint as string,
    reportSeparate: feedbackCopy.reportSeparate as string,
    categories: FEEDBACK_CATEGORIES,
    category: 'BUG' as FeedbackCategory,
    subject: '',
    description: '',
    contactPhone: '',
    shots: [] as ShotItem[],
    busy: false,
    notice: '',
    idempotencyKey: '',
  },

  feedbackSubmitted: false,

  onLoad(options: { category?: string; activityId?: string; groupId?: string }) {
    const category = FEEDBACK_CATEGORIES.some((row) => row.value === options.category)
      ? (options.category as FeedbackCategory)
      : 'BUG';
    this.setData({ category });
    (this as unknown as { pendingActivityId?: string; pendingGroupId?: string }).pendingActivityId =
      options.activityId || '';
    (this as unknown as { pendingActivityId?: string; pendingGroupId?: string }).pendingGroupId =
      options.groupId || '';
  },

  onUnload() {
    if (this.feedbackSubmitted) return;
    const sessions = this.data.shots.map((row) => row.sessionId).filter(Boolean);
    sessions.forEach((sessionId) => void this.cancelUploadSession(sessionId));
  },

  onCategory(event: WechatMiniprogram.TouchEvent) {
    const value = String(event.currentTarget.dataset.value || '') as FeedbackCategory;
    if (!value) return;
    this.setData({ category: value });
  },

  onSubject(event: WechatMiniprogram.Input) {
    this.setData({ subject: event.detail.value });
  },

  onDescription(event: WechatMiniprogram.Input) {
    this.setData({ description: event.detail.value });
  },

  onPhone(event: WechatMiniprogram.Input) {
    this.setData({ contactPhone: event.detail.value });
  },

  onPickShot() {
    const remain = 3 - this.data.shots.length;
    if (remain <= 0) {
      this.setData({ notice: feedbackCopy.attachHint });
      return;
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const added: ShotItem[] = (result.tempFiles || []).map((file, index) => ({
          localId: `shot-${Date.now()}-${index}`,
          path: file.tempFilePath,
          fileId: '',
          sessionId: '',
          uploading: true,
          error: '',
        }));
        this.setData({ shots: this.data.shots.concat(added), notice: '' });
        added.forEach((item, index) => {
          const size = Number((result.tempFiles || [])[index]?.size || 0);
          void this.uploadOne(item.localId, item.path, size);
        });
      },
    });
  },

  async cancelUploadSession(sessionId?: string) {
    const id = String(sessionId || '');
    if (!id) return;
    try {
      await uploadService.cancel(id);
    } catch {
      // best-effort
    }
  },

  async uploadOne(localId: string, path: string, sizeBytes: number) {
    try {
      const uploaded = await uploadFeedbackImage({ path, sizeBytes, nameHint: path.split('/').pop() });
      const stillPresent = this.data.shots.some((row) => row.localId === localId);
      if (!stillPresent) {
        void this.cancelUploadSession(uploaded.sessionId);
        return;
      }
      this.setData({
        shots: this.data.shots.map((row) =>
          row.localId === localId
            ? { ...row, fileId: uploaded.fileId, sessionId: uploaded.sessionId, uploading: false, error: '' }
            : row,
        ),
      });
    } catch (error) {
      if (!this.data.shots.some((row) => row.localId === localId)) return;
      this.setData({
        shots: this.data.shots.map((row) =>
          row.localId === localId
            ? { ...row, uploading: false, error: mapFeedbackError(error) }
            : row,
        ),
      });
    }
  },

  onRemoveShot(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const removed = this.data.shots.find((row) => row.localId === id);
    this.setData({ shots: this.data.shots.filter((row) => row.localId !== id) });
    if (removed?.sessionId) void this.cancelUploadSession(removed.sessionId);
  },

  async onSubmit() {
    if (this.data.busy) return;
    if (this.data.shots.some((row) => row.uploading)) {
      this.setData({ notice: '截图仍在上传，请稍候' });
      return;
    }
    if (this.data.shots.some((row) => row.error || !row.fileId)) {
      this.setData({ notice: '请移除失败截图或重新添加' });
      return;
    }
    const attachmentFileIds = this.data.shots.map((row) => row.fileId).filter(Boolean);
    const invalid = validateCreateFeedbackInput({
      category: this.data.category,
      subject: this.data.subject,
      description: this.data.description,
      contactPhone: this.data.contactPhone,
      attachmentFileIds,
    });
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      let key = this.data.idempotencyKey;
      if (!key) {
        key = await newIdempotencyKey('feedback-create');
        this.setData({ idempotencyKey: key });
      }
      const host = this as unknown as { pendingActivityId?: string; pendingGroupId?: string };
      const clientContext = buildFeedbackClientContext({
        topic: this.data.category,
        activityId: host.pendingActivityId,
        groupId: host.pendingGroupId,
      });
      const ticket = await feedbackService.create(
        {
          category: this.data.category,
          subject: this.data.subject.trim(),
          description: this.data.description.trim(),
          contactPhone: this.data.contactPhone.trim() || undefined,
          clientContext,
          attachmentFileIds: attachmentFileIds.length ? attachmentFileIds : undefined,
        },
        key,
      );
      // 截图已绑定工单：勿在 onUnload 里 cancel
      this.feedbackSubmitted = true;
      wx.showToast({ title: feedbackCopy.success, icon: 'success' });
      wx.redirectTo({
        url: `${ROUTES.feedbackDetail}?id=${encodeURIComponent(ticket.id)}`,
      });
    } catch (error) {
      this.setData({ notice: mapFeedbackError(error), idempotencyKey: '' });
    } finally {
      this.setData({ busy: false });
    }
  },

  openList() {
    wx.navigateTo({ url: ROUTES.feedbackList });
  },
});
