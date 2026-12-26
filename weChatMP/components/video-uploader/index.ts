import { DEFAULT_THEME_ICONS } from '../../constants/theme-icons';
import { hideLoading, showLoading, showToast } from '../../utils/ui-overlay';
import { AppError, assertCurrentSession } from '../../services/http';
import {
  DEFAULT_UPLOAD_LIMITS,
  CreateUploadSessionInput,
  VIDEO_PART_SIZE_BYTES,
  classifyUploadFile,
  expectedPartCount,
  formatBytes,
  uploadService,
  validateAttachmentSelection,
} from '../../services/uploads';
import { createLocalVideoPartUploader } from '../../utils/cos-put';
import { createOssVideoPartUploader } from '../../utils/oss-put';
import { newIdempotencyKey } from '../../utils/idempotency';
import { compressForUpload } from '../../utils/media-compress';
import { newUuid } from '../../utils/uuid';
import { authStore } from '../../stores/auth';

type VideoStatus = 'idle' | 'queued' | 'creating' | 'uploading' | 'assembling' | 'completing' | 'uploaded' | 'failed' | 'canceled';

interface VideoItem {
  localId: string;
  tempPath: string;
  thumbPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sizeLabel: string;
  durationSec: number;
  durationLabel: string;
  status: VideoStatus;
  statusLabel: string;
  progress: number;
  error: string;
  coverHint: string;
  sessionId: string;
  fileId: string;
  idempotencyKey: string;
  requestSnapshot?: CreateUploadSessionInput | null;
  transferComplete?: boolean;
  assemblyComplete?: boolean;
  localAssembly?: boolean;
  sessionVersion?: number | null;
}

const statusLabels: Record<VideoStatus, string> = {
  idle: '未选择',
  queued: '等待上传',
  creating: '申请凭证',
  uploading: '分片上传中',
  assembling: '组装中',
  completing: '确认中',
  uploaded: '已完成',
  failed: '失败',
  canceled: '已取消',
};

const emptyItem = (): VideoItem => ({
  localId: '',
  tempPath: '',
  thumbPath: '',
  originalName: '',
  mimeType: '',
  sizeBytes: 0,
  sizeLabel: '',
  durationSec: 0,
  durationLabel: '',
  status: 'idle',
  statusLabel: statusLabels.idle,
  progress: 0,
  error: '',
  coverHint: '',
  sessionId: '',
  fileId: '',
  idempotencyKey: '',
  requestSnapshot: null, transferComplete: false, assemblyComplete: false,
  localAssembly: false, sessionVersion: null,
});

function errorText(error: unknown): string {
  return error instanceof AppError ? error.message : '视频上传失败，请重试';
}

Component({
  properties: {
    themeIcons: { type: Object, value: DEFAULT_THEME_ICONS },
    activityId: { type: String, value: '' },
    batchId: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
    maxVideoMb: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxVideoBytes / (1024 * 1024) },
    maxDurationSec: { type: Number, value: DEFAULT_UPLOAD_LIMITS.maxVideoDurationSec },
  },

  data: {
    item: emptyItem(),
    previewSrc: '',
    coverUrl: '',
    maxVideoMb: DEFAULT_UPLOAD_LIMITS.maxVideoBytes / (1024 * 1024),
    maxDurationSec: DEFAULT_UPLOAD_LIMITS.maxVideoDurationSec,
    ownedBatchId: '',
  },

  lifetimes: {
    async attached() {
      const host = this as unknown as { putAbort: (() => void) | null };
      host.putAbort = null;
      const ownedBatchId = this.properties.batchId || (await newUuid());
      this.setData({
        ownedBatchId,
        maxVideoMb: this.properties.maxVideoMb,
        maxDurationSec: this.properties.maxDurationSec,
      });
      this.emitChange();
    },
    detached() {
      const host = this as unknown as { putAbort: (() => void) | null };
      host.putAbort?.();
      host.putAbort = null;
    },
  },

  methods: {
    hostState() {
      return this as unknown as { putAbort: (() => void) | null };
    },

    emitChange() {
      const item = this.data.item;
      const ready = !item.localId || item.status === 'uploaded';
      this.triggerEvent('change', {
        batchId: this.data.ownedBatchId || this.properties.batchId,
        ready,
        item: item.localId
          ? {
              localId: item.localId,
              sessionId: item.sessionId || null,
              fileId: item.fileId || null,
              category: 'VIDEO',
              originalName: item.originalName,
              sizeBytes: item.sizeBytes,
              sizeLabel: item.sizeLabel,
              durationSec: item.durationSec,
              status: item.status,
              statusLabel: item.statusLabel,
              tempPath: item.tempPath,
              thumbPath: item.thumbPath,
            }
          : null,
        uploadedSessionIds: item.status === 'uploaded' && item.sessionId ? [item.sessionId] : [],
        uploadedFileIds: item.status === 'uploaded' && item.fileId ? [item.fileId] : [],
      });
    },

    setItem(patch: Partial<VideoItem>) {
      const item = { ...this.data.item, ...patch };
      if (patch.status) item.statusLabel = statusLabels[patch.status];
      this.setData({ item });
      this.emitChange();
    },

    chooseVideo() {
      if (this.properties.disabled || !this.properties.activityId || this.data.item.localId) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['video'],
        sourceType: ['album', 'camera'],
        maxDuration: Number(this.properties.maxDurationSec) || 300,
        camera: 'back',
        // compressed video preferred per M3-PM-01 / design §25.2
        success: (result) => {
          const file = result.tempFiles[0];
          if (!file) return;
          void this.compressThenEnqueue(file);
        },
        fail: (error) => {
          if (/cancel/i.test(error.errMsg || '')) return;
          showToast({ title: '无法选择视频，请检查权限', icon: 'none' });
        },
      });
    },

    async compressThenEnqueue(file: WechatMiniprogram.MediaFile) {
      showLoading({ title: '压缩视频…', mask: true });
      try {
        const compressed = await compressForUpload({
          path: file.tempFilePath,
          sizeBytes: file.size,
          category: 'VIDEO',
          mimeType: 'video/mp4',
          scene: 'feed',
          durationSec: file.duration,
        });
        void this.enqueueVideo({
          tempFilePath: compressed.path,
          size: compressed.sizeBytes || file.size,
          duration: file.duration,
          thumbTempFilePath: file.thumbTempFilePath,
        });
      } finally {
        hideLoading();
      }
    },

    async enqueueVideo(file: {
      tempFilePath: string;
      size: number;
      duration?: number;
      thumbTempFilePath?: string;
    }) {
      const rawName = file.tempFilePath.split('/').pop() || `video-${Date.now()}.mp4`;
      const name = /\.(mp4|mov)$/i.test(rawName) ? rawName : `${rawName}.mp4`;
      const classified = classifyUploadFile(name);
      if (!classified || classified.category !== 'VIDEO') {
        showToast({ title: '仅支持 mp4/mov', icon: 'none' });
        return;
      }
      const durationSec = Number(file.duration) || 0;
      const error = validateAttachmentSelection({
        next: {
          category: 'VIDEO',
          sizeBytes: file.size,
          originalName: name,
          durationSec,
        },
        existing: [],
        limits: {
          ...DEFAULT_UPLOAD_LIMITS,
          maxVideoBytes: (Number(this.properties.maxVideoMb) || 100) * 1024 * 1024,
          maxVideoDurationSec: Number(this.properties.maxDurationSec) || 300,
        },
      });
      if (error) {
        showToast({ title: error, icon: 'none' });
        return;
      }
      this.setData({ previewSrc: '', coverUrl: '' });
      this.setItem({
        ...emptyItem(),
        localId: await newUuid(),
        tempPath: file.tempFilePath,
        thumbPath: file.thumbTempFilePath || '',
        originalName: name,
        mimeType: classified.mimeType,
        sizeBytes: file.size,
        sizeLabel: formatBytes(file.size),
        durationSec,
        durationLabel: `${Math.round(durationSec)} 秒`,
        status: 'queued',
        progress: 0,
        error: '',
        coverHint: file.thumbTempFilePath ? '已生成客户端封面预览' : '无客户端封面；服务端封面待 fileId 接口补齐',
        sessionId: '',
        fileId: '',
        idempotencyKey: '',
      });
      void this.upload();
    },

    async upload() {
      const host = this.hostState();
      const current = this.data.item;
      if (!current.localId || current.status !== 'queued') return;
      const version = current.sessionVersion ?? authStore.getSessionVersion();
      const ensureActive = () => {
        assertCurrentSession(version);
        if (this.data.item.localId !== current.localId || this.data.item.status === 'canceled') {
          throw new AppError('上传已取消', 'UPLOAD_CANCELED');
        }
      };
      this.setItem({ status: 'creating', sessionVersion: version, error: '' });
      try {
        ensureActive();
        const requestSnapshot = current.requestSnapshot || {
          activityId: this.properties.activityId,
          batchId: this.data.ownedBatchId || this.properties.batchId,
          category: 'VIDEO' as const, originalName: current.originalName,
          mimeType: current.mimeType, sizeBytes: current.sizeBytes,
        };
        this.setItem({ requestSnapshot });
        let key = current.idempotencyKey;
        if (!key) {
          key = await newIdempotencyKey('video-upload');
          ensureActive();
          this.setItem({ idempotencyKey: key });
        }
        let sessionId = current.sessionId;
        if (!current.transferComplete) {
          const session = await uploadService.createSession(requestSnapshot, key);
          ensureActive();
          sessionId = session.id;
          this.setItem({ sessionId });
          if (session.status === 'UPLOADED') {
            this.setItem({ transferComplete: true, assemblyComplete: true });
          } else {
            if (session.status !== 'PENDING') throw new AppError('上传会话不可继续，请移除后重新选择', 'UPLOAD_EXPIRED');
            if (!session.grant?.multipart) throw new AppError('服务端未返回视频分片凭证', 'UPLOAD_GRANT_INVALID');
            if (Date.parse(session.expiresAt) <= Date.now()) throw new AppError('上传凭证已过期，请移除后重新选择', 'UPLOAD_EXPIRED');
            if (session.grant.mode !== 'local' && session.grant.mode !== 'oss') {
              throw new AppError('真实 COS 视频分片待云凭证联调；请使用本地模式', 'UPLOAD_COS_VIDEO_PENDING');
            }
            const partSize = session.grant.partSizeBytes || VIDEO_PART_SIZE_BYTES;
            const partCount = session.grant.partCount || expectedPartCount(current.sizeBytes, partSize);
            this.setItem({ status: 'uploading', progress: 10, localAssembly: session.grant.mode === 'local' });
            const uploadInput = {
              sessionId, filePath: current.tempPath, sizeBytes: current.sizeBytes,
              partSizeBytes: partSize, partCount,
              onProgress: (progress: number) => {
                if (authStore.isCurrentSession(version) && this.data.item.localId === current.localId) this.setItem({ progress });
              },
            };
            const uploader = session.grant.mode === 'oss'
              ? createOssVideoPartUploader({ ...uploadInput, grant: session.grant, mimeType: current.mimeType })
              : createLocalVideoPartUploader(uploadInput);
            host.putAbort = uploader.abort;
            await uploader.promise;
            host.putAbort = null;
            ensureActive();
            this.setItem({ transferComplete: true });
          }
        }
        if (this.data.item.localAssembly && !this.data.item.assemblyComplete) {
          this.setItem({ status: 'assembling', progress: 90 });
          await uploadService.assembleLocalVideo(sessionId);
          ensureActive();
          this.setItem({ assemblyComplete: true });
        }
        this.setItem({ status: 'completing', progress: 95 });
        const completed = await uploadService.complete(sessionId);
        ensureActive();
        this.setItem({
          status: 'uploaded',
          progress: 100,
          error: '',
          fileId: completed.fileId || '',
          coverHint: completed.fileId
            ? '上传完成。可用 fileId 轮询封面短链。'
            : '上传完成，但 complete 未返回 fileId，无法绑定打卡与封面轮询。',
        });
      } catch (error) {
        if (this.data.item.localId !== current.localId) return;
        host.putAbort = null;
        if (error instanceof AppError && error.code === 'UPLOAD_CANCELED') {
          this.setItem({ status: 'canceled', progress: 0, error: '' });
          return;
        }
        if (this.data.item.localId !== current.localId) return;
        this.setItem({ status: 'failed', progress: 0, error: errorText(error) });
      }
    },

    retry() {
      if (this.data.item.status !== 'failed') return;
      this.setItem({ status: 'queued', error: '', progress: 0 });
      void this.upload();
    },

    async cancel() {
      const host = this.hostState();
      const item = this.data.item;
      if (!item.localId || item.status === 'uploaded' || item.status === 'canceled' || item.status === 'idle') return;
      host.putAbort?.();
      host.putAbort = null;
      if (item.sessionId) {
        try {
          await uploadService.cancel(item.sessionId);
        } catch {
          // best-effort
        }
      }
      this.setItem({ status: 'canceled', progress: 0, error: '' });
    },

    async remove() {
      const host = this.hostState();
      const item = this.data.item;
      host.putAbort?.();
      host.putAbort = null;
      if (item.sessionId && item.status !== 'canceled') {
        try {
          await uploadService.cancel(item.sessionId);
        } catch {
          // ignore
        }
      }
      this.setData({ item: emptyItem(), previewSrc: '', coverUrl: '' });
      this.emitChange();
    },

    previewVideo() {
      const item = this.data.item;
      if (!item.tempPath) return;
      this.setData({ previewSrc: item.tempPath });
    },

    previewCover() {
      const thumb = this.data.item.thumbPath || this.data.coverUrl;
      if (!thumb) return;
      wx.previewImage({ urls: [thumb], current: thumb });
    },
  },
});
