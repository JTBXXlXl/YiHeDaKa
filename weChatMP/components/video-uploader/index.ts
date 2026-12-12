import { AppError } from '../../services/http';
import {
  DEFAULT_UPLOAD_LIMITS,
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
});

function errorText(error: unknown): string {
  return error instanceof AppError ? error.message : '视频上传失败，请重试';
}

Component({
  properties: {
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
          wx.showToast({ title: '无法选择视频，请检查权限', icon: 'none' });
        },
      });
    },

    async compressThenEnqueue(file: WechatMiniprogram.MediaFile) {
      wx.showLoading({ title: '压缩视频…', mask: true });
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
        wx.hideLoading();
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
        wx.showToast({ title: '仅支持 mp4/mov', icon: 'none' });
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
        wx.showToast({ title: error, icon: 'none' });
        return;
      }
      this.setData({ previewSrc: '', coverUrl: '' });
      this.setItem({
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
      try {
        let key = current.idempotencyKey;
        if (!key) {
          key = await newIdempotencyKey('video-upload');
          this.setItem({ idempotencyKey: key });
        }
        this.setItem({ status: 'creating', progress: 5, error: '' });
        const session = await uploadService.createSession(
          {
            activityId: this.properties.activityId,
            batchId: this.data.ownedBatchId || this.properties.batchId,
            category: 'VIDEO',
            originalName: current.originalName,
            mimeType: current.mimeType,
            sizeBytes: current.sizeBytes,
          },
          key,
        );
        if (!session.grant?.multipart) {
          throw new AppError('服务端未返回视频分片凭证', 'UPLOAD_GRANT_INVALID');
        }
        if (Date.parse(session.expiresAt) <= Date.now()) {
          throw new AppError('上传凭证已过期，请重试', 'UPLOAD_EXPIRED');
        }
        if (session.grant.mode !== 'local' && session.grant.mode !== 'oss') {
          throw new AppError('真实 COS 视频分片待云凭证联调；请使用本地模式', 'UPLOAD_COS_VIDEO_PENDING');
        }
        const partSize = session.grant.partSizeBytes || VIDEO_PART_SIZE_BYTES;
        const partCount = session.grant.partCount || expectedPartCount(current.sizeBytes, partSize);
        this.setItem({ sessionId: session.id, status: 'uploading', progress: 10 });
        const uploadInput = {
          sessionId: session.id,
          filePath: current.tempPath,
          sizeBytes: current.sizeBytes,
          partSizeBytes: partSize,
          partCount,
          onProgress: (progress: number) => this.setItem({ progress }),
        };
        const uploader = session.grant.mode === 'oss'
          ? createOssVideoPartUploader({ ...uploadInput, grant: session.grant, mimeType: current.mimeType })
          : createLocalVideoPartUploader(uploadInput);
        host.putAbort = uploader.abort;
        await uploader.promise;
        host.putAbort = null;
        this.setItem({ status: 'assembling', progress: 90 });
        if (session.grant.mode === 'local') await uploadService.assembleLocalVideo(session.id);
        this.setItem({ status: 'completing', progress: 95 });
        const completed = await uploadService.complete(session.id);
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
        host.putAbort = null;
        if (error instanceof AppError && error.code === 'UPLOAD_CANCELED') {
          this.setItem({ status: 'canceled', progress: 0, error: '' });
          return;
        }
        const expired =
          error instanceof AppError &&
          (error.code === 'UPLOAD_EXPIRED' || /过期|凭证/.test(error.message));
        this.setItem({
          status: 'failed',
          progress: 0,
          error: errorText(error),
          idempotencyKey: expired ? '' : this.data.item.idempotencyKey,
          sessionId: expired ? '' : this.data.item.sessionId,
        });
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
