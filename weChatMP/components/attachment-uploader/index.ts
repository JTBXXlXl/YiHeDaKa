import { DEFAULT_THEME_ICONS } from '../../constants/theme-icons';
import { showToast } from '../../utils/ui-overlay';
import { AppError, assertCurrentSession } from '../../services/http';
import {
  ATTACHMENT_FILE_EXTS,
  DEFAULT_UPLOAD_LIMITS,
  UploadCategory,
  UploadLimits,
  CreateUploadSessionInput,
  attachmentsReady,
  buildChooseMessageExtensions,
  classifyUploadFile,
  formatBytes,
  sniffImageFile,
  uploadService,
  validateAttachmentSelection,
} from '../../services/uploads';
import { putUploadObject, BinaryPutTask } from '../../utils/cos-put';
import { newIdempotencyKey } from '../../utils/idempotency';
import { compressForUpload } from '../../utils/media-compress';
import { newUuid } from '../../utils/uuid';
import { authStore } from '../../stores/auth';

type ItemStatus = 'queued' | 'creating' | 'uploading' | 'completing' | 'uploaded' | 'failed' | 'canceled';

interface AttachmentItem {
  localId: string;
  tempPath: string;
  originalName: string;
  mimeType: string;
  category: UploadCategory;
  sizeBytes: number;
  sizeLabel: string;
  status: ItemStatus;
  statusLabel: string;
  progress: number;
  error: string;
  sessionId: string;
  fileId: string;
  idempotencyKey: string;
  requestSnapshot?: CreateUploadSessionInput;
  transferComplete?: boolean;
  sessionVersion?: number;
}

const statusLabels: Record<ItemStatus, string> = {
  queued: '等待上传',
  creating: '申请凭证',
  uploading: '上传中',
  completing: '确认中',
  uploaded: '已完成',
  failed: '失败',
  canceled: '已取消',
};

function errorText(error: unknown): string {
  return error instanceof AppError ? error.message : '上传失败，请重试';
}

Component({
  properties: {
    themeIcons: { type: Object, value: DEFAULT_THEME_ICONS },
    activityId: { type: String, value: '' },
    batchId: { type: String, value: '' },
    enableImage: { type: Boolean, value: true },
    enableFile: { type: Boolean, value: true },
    hideToolbar: { type: Boolean, value: false },
    hideSummary: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    /** 父页通过递增信号触发选图，避免 selectComponent 调方法失败 */
    pickImageSignal: { type: Number, value: 0 },
    /** 父页通过递增信号触发选文件 */
    pickFileSignal: { type: Number, value: 0 },
    maxImageCount: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxImageCount },
    maxFileCount: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxFileCount },
    maxImageMb: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxImageBytes / (1024 * 1024) },
    maxFileMb: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxFileBytes / (1024 * 1024) },
    maxTotalMb: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024) },
    concurrency: { type: Number, value: 3 },
  },

  data: {
    batchId: '',
    items: [] as AttachmentItem[],
    ready: true,
    usedLabel: '0 B',
    totalMb: DEFAULT_UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024),
    limits: DEFAULT_UPLOAD_LIMITS,
  },

  observers: {
    batchId(value: string) {
      if (value && value !== this.data.batchId) this.setData({ batchId: value });
    },
    pickImageSignal(value: number) {
      if (!value) return;
      // 延后到下一帧，确保父页 setData 后的 activityId / disabled 已同步到本组件
      setTimeout(() => this.chooseImages(), 0);
    },
    pickFileSignal(value: number) {
      if (!value) return;
      setTimeout(() => this.chooseFiles(), 0);
    },
  },

  lifetimes: {
    async attached() {
      const host = this as unknown as { putTasks: Record<string, BinaryPutTask>; pumping: boolean };
      host.putTasks = {};
      host.pumping = false;
      const batchId = this.properties.batchId || (await newUuid());
      this.setData({
        batchId: this.properties.batchId || batchId,
        totalMb: this.properties.maxTotalMb,
        limits: this.currentLimits(),
      });
      this.emitChange();
    },
    detached() {
      const host = this as unknown as { putTasks: Record<string, BinaryPutTask> };
      Object.values(host.putTasks || {}).forEach((task) => task.abort());
      host.putTasks = {};
    },
  },

  methods: {
    hostState() {
      return this as unknown as { putTasks: Record<string, BinaryPutTask>; pumping: boolean };
    },

    /** 父页关闭弹层且不提交时，主动清空并释放上传会话（勿在页面成功提交后调用） */
    clearAllUploads(preserveUploaded = false) {
      const host = this.hostState();
      Object.values(host.putTasks || {}).forEach((task) => task.abort());
      host.putTasks = {};
      const previous = [...(this.data.items || [])];
      this.setData({ items: [] });
      this.emitChange();
      previous.forEach((item) => {
        if (!item.sessionId || item.status === 'canceled' || (preserveUploaded && item.status === 'uploaded')) return;
        void uploadService.cancel(item.sessionId).catch(() => undefined);
      });
    },

    currentLimits(): UploadLimits {
      return {
        ...DEFAULT_UPLOAD_LIMITS,
        maxImageCount: Number(this.properties.maxImageCount) || DEFAULT_UPLOAD_LIMITS.maxImageCount,
        maxFileCount: Number(this.properties.maxFileCount) || DEFAULT_UPLOAD_LIMITS.maxFileCount,
        maxImageBytes: (Number(this.properties.maxImageMb) || 10) * 1024 * 1024,
        maxFileBytes: (Number(this.properties.maxFileMb) || 50) * 1024 * 1024,
        maxTotalBytes: (Number(this.properties.maxTotalMb) || 100) * 1024 * 1024,
      };
    },

    emitChange() {
      const items = this.data.items.filter((item) => item.status !== 'canceled');
      const ready = attachmentsReady(items);
      const used = items.reduce((sum, item) => sum + item.sizeBytes, 0);
      this.setData({ ready, usedLabel: formatBytes(used), limits: this.currentLimits(), totalMb: this.properties.maxTotalMb });
      this.triggerEvent('change', {
        batchId: this.data.batchId,
        ready,
        summary: items.length ? `${ready ? '全部附件已上传完成' : '存在未完成附件时不能提交'} · 已用 ${formatBytes(used)} / ${this.properties.maxTotalMb} MB` : '',
        items: items.map((item) => ({
          localId: item.localId,
          sessionId: item.sessionId || null,
          fileId: item.fileId || null,
          category: item.category,
          originalName: item.originalName,
          sizeBytes: item.sizeBytes,
          sizeLabel: item.sizeLabel,
          status: item.status,
          statusLabel: item.statusLabel,
          tempPath: item.tempPath,
        })),
        uploadedSessionIds: items
          .filter((item) => item.status === 'uploaded' && item.sessionId)
          .map((item) => item.sessionId),
        uploadedFileIds: items
          .filter((item) => item.status === 'uploaded' && item.fileId)
          .map((item) => item.fileId),
      });
    },

    patchItem(localId: string, patch: Partial<AttachmentItem>) {
      const items = this.data.items.map((item) => {
        if (item.localId !== localId) return item;
        const next = { ...item, ...patch };
        if (patch.status) next.statusLabel = statusLabels[patch.status];
        return next;
      });
      this.setData({ items });
      this.emitChange();
    },

    chooseImages() {
      if (this.properties.disabled || !this.properties.activityId) return;
      const remain = this.currentLimits().maxImageCount - this.data.items.filter((item) => item.category === 'IMAGE' && item.status !== 'canceled').length;
      if (remain <= 0) {
        showToast({ title: '图片数量已达上限', icon: 'none' });
        return;
      }
      wx.chooseMedia({
        count: Math.min(remain, 9),
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          void this.enqueueFiles(
            result.tempFiles.map((file) => {
              const raw = file.tempFilePath.split('/').pop() || `image-${Date.now()}.jpg`;
              // 保留原始后缀以便识别 HEIC/WebP 等，上传前再统一转 JPEG
              const name = /\.[a-z0-9]+$/i.test(raw) ? raw : `${raw}.jpg`;
              return { path: file.tempFilePath, name, size: file.size };
            }),
          );
        },
      });
    },

    chooseFiles() {
      if (this.properties.disabled || !this.properties.activityId) return;
      const remain =
        this.currentLimits().maxFileCount -
        this.data.items.filter((item) => item.category !== 'IMAGE' && item.status !== 'canceled')
          .length;
      if (remain <= 0) {
        showToast({ title: '文件数量已达上限', icon: 'none' });
        return;
      }
      wx.chooseMessageFile({
        count: Math.min(remain, 5),
        type: 'file',
        extension: buildChooseMessageExtensions(ATTACHMENT_FILE_EXTS),
        success: (result) => {
          void this.enqueueFiles(
            result.tempFiles.map((file) => ({
              path: file.path,
              name: file.name,
              size: file.size,
            })),
          );
        },
        fail: (error) => this.onChooseFileFail(error),
      });
    },

    onChooseFileFail(error: WechatMiniprogram.GeneralCallbackResult) {
      const msg = error?.errMsg || '';
      if (/cancel|取消/i.test(msg)) return;
      showToast({ title: '无法打开文件选择', icon: 'none' });
    },

    async enqueueFiles(files: Array<{ path: string; name: string; size: number; mimeHint?: string }>) {
      const limits = this.currentLimits();
      const nextItems = [...this.data.items];
      for (const file of files) {
        let mimeHint = file.mimeHint;
        let classified = classifyUploadFile(file.name, mimeHint);
        // 无扩展名或后缀异常时，尝试按文件头识别图片
        if (!classified) {
          const sniffed = await sniffImageFile(file.path).catch(() => null);
          if (sniffed) {
            mimeHint = sniffed;
            classified = classifyUploadFile(
              /\.[a-z0-9]+$/i.test(file.name) ? file.name : `${file.name}.jpg`,
              sniffed,
            );
          }
        }
        if (!classified) {
          showToast({ title: `${file.name} 类型不支持`, icon: 'none' });
          continue;
        }
        if (classified.category === 'IMAGE' && !this.properties.enableImage) {
          showToast({ title: '当前不允许上传图片', icon: 'none' });
          continue;
        }
        if (classified.category !== 'IMAGE' && !this.properties.enableFile) {
          showToast({ title: '当前不允许上传文件', icon: 'none' });
          continue;
        }
        const error = validateAttachmentSelection({
          next: { category: classified.category, sizeBytes: file.size, originalName: file.name },
          existing: nextItems.filter((item) => item.status !== 'canceled'),
          limits,
        });
        if (error) {
          showToast({ title: error, icon: 'none' });
          continue;
        }
        nextItems.push({
          localId: await newUuid(),
          tempPath: file.path,
          originalName: file.name,
          mimeType: classified.mimeType,
          category: classified.category,
          sizeBytes: file.size,
          sizeLabel: formatBytes(file.size),
          status: 'queued',
          statusLabel: statusLabels.queued,
          progress: 0,
          error: '',
          sessionId: '',
          fileId: '',
          idempotencyKey: '',
        });
      }
      this.setData({ items: nextItems });
      this.emitChange();
      void this.pump();
    },

    async pump() {
      const host = this.hostState();
      if (host.pumping) return;
      host.pumping = true;
      try {
        const limit = Math.max(1, Number(this.properties.concurrency) || 3);
        while (true) {
          const active = this.data.items.filter((item) =>
            ['creating', 'uploading', 'completing'].includes(item.status),
          ).length;
          const available = limit - active;
          if (available <= 0) break;
          const queued = this.data.items.filter((item) => item.status === 'queued').slice(0, available);
          if (!queued.length) break;
          await Promise.all(queued.map((item) => this.uploadOne(item.localId)));
        }
      } finally {
        host.pumping = false;
        if (this.data.items.some((item) => item.status === 'queued')) void this.pump();
      }
    },

    async uploadOne(localId: string) {
      const host = this.hostState();
      const item = this.data.items.find((entry) => entry.localId === localId);
      if (!item || item.status !== 'queued') return;
      const version = item.sessionVersion ?? authStore.getSessionVersion();
      const ensureActive = () => {
        assertCurrentSession(version);
        const active = this.data.items.find((entry) => entry.localId === localId);
        if (!active || active.status === 'canceled') throw new AppError('上传已取消', 'UPLOAD_CANCELED');
      };
      this.patchItem(localId, { status: 'creating', sessionVersion: version, error: '' });
      try {
        ensureActive();
        if (!item.requestSnapshot) {
          const compressed = await compressForUpload({
            path: item.tempPath, sizeBytes: item.sizeBytes, nameHint: item.originalName,
            mimeType: item.mimeType, category: item.category, scene: 'feed',
          });
          ensureActive();
          const requestSnapshot: CreateUploadSessionInput = {
            activityId: this.properties.activityId,
            batchId: this.properties.batchId || this.data.batchId,
            category: item.category,
            originalName: compressed.nameHint || item.originalName,
            mimeType: compressed.mimeType || item.mimeType,
            sizeBytes: compressed.sizeBytes,
          };
          this.patchItem(localId, {
            requestSnapshot, tempPath: compressed.path, sizeBytes: compressed.sizeBytes,
            sizeLabel: formatBytes(compressed.sizeBytes), originalName: requestSnapshot.originalName,
            mimeType: requestSnapshot.mimeType,
          });
        }
        if (!item.idempotencyKey) {
          const key = await newIdempotencyKey('upload');
          ensureActive();
          this.patchItem(localId, { idempotencyKey: key });
        }
        const ready = this.data.items.find((entry) => entry.localId === localId)!;
        let sessionId = ready.sessionId;
        // A lost complete response must never cause another PUT or a new session.
        if (!ready.transferComplete) {
          const session = await uploadService.createSession(ready.requestSnapshot!, ready.idempotencyKey);
          ensureActive();
          sessionId = session.id;
          this.patchItem(localId, { sessionId });
          if (session.status === 'UPLOADED') {
            this.patchItem(localId, { transferComplete: true });
          } else {
            if (session.status !== 'PENDING') throw new AppError('上传会话不可继续，请移除后重新选择', 'UPLOAD_EXPIRED');
            if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
            if (Date.parse(session.expiresAt) <= Date.now()) throw new AppError('上传凭证已过期，请移除后重新选择', 'UPLOAD_EXPIRED');
            this.patchItem(localId, { status: 'uploading', progress: 35 });
            const putTask = await putUploadObject({ grant: session.grant, filePath: ready.tempPath, mimeType: ready.mimeType });
            ensureActive();
            host.putTasks[localId] = putTask;
            await putTask.promise;
            delete host.putTasks[localId];
            ensureActive();
            this.patchItem(localId, { transferComplete: true });
          }
        }
        this.patchItem(localId, { status: 'completing', progress: 85 });
        const completed = await uploadService.complete(sessionId);
        ensureActive();
        this.patchItem(localId, {
          status: 'uploaded',
          progress: 100,
          error: '',
          fileId: completed.fileId || '',
        });
      } catch (error) {
        delete host.putTasks[localId];
        if (error instanceof AppError && error.code === 'UPLOAD_CANCELED') {
          this.patchItem(localId, { status: 'canceled', progress: 0, error: '' });
          return;
        }
        // Keep the key, request snapshot and session even for expiry/conflict messages.
        // Only an explicit remove/reselection starts a different upload intent.
        this.patchItem(localId, { status: 'failed', progress: 0, error: errorText(error) });
      }
    },

    retryItem(event: WechatMiniprogram.TouchEvent) {
      const localId = (event.currentTarget.dataset as { id: string }).id;
      const item = this.data.items.find((entry) => entry.localId === localId);
      if (!item || item.status !== 'failed') return;
      this.patchItem(localId, { status: 'queued', error: '', progress: 0 });
      void this.pump();
    },

    async cancelItem(event: WechatMiniprogram.TouchEvent) {
      const host = this.hostState();
      const localId = (event.currentTarget.dataset as { id: string }).id;
      const item = this.data.items.find((entry) => entry.localId === localId);
      if (!item || item.status === 'uploaded' || item.status === 'canceled') return;
      host.putTasks[localId]?.abort();
      delete host.putTasks[localId];
      if (item.sessionId) {
        try {
          await uploadService.cancel(item.sessionId);
        } catch {
          // cancel is best-effort; UI still marks canceled
        }
      }
      this.patchItem(localId, { status: 'canceled', progress: 0, error: '' });
    },

    async removeByLocalId(localId: string) {
      const host = this.hostState();
      const item = this.data.items.find((entry) => entry.localId === localId);
      if (!item) return;
      host.putTasks[localId]?.abort();
      delete host.putTasks[localId];
      if (item.sessionId && item.status !== 'canceled') {
        try {
          await uploadService.cancel(item.sessionId);
        } catch {
          // ignore
        }
      }
      this.setData({ items: this.data.items.filter((entry) => entry.localId !== localId) });
      this.emitChange();
    },

    async removeItem(event: WechatMiniprogram.TouchEvent) {
      const localId = (event.currentTarget.dataset as { id: string }).id;
      await this.removeByLocalId(localId);
    },

    previewImage(event: WechatMiniprogram.TouchEvent) {
      const url = (event.currentTarget.dataset as { url: string }).url;
      const urls = this.data.items.filter((item) => item.category === 'IMAGE').map((item) => item.tempPath);
      wx.previewImage({ current: url, urls });
    },
  },
});
