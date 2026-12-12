import { AppError } from '../../services/http';
import {
  audioCopy,
  DEFAULT_AUDIO_MAX_MS,
  DEFAULT_AUDIO_MIN_MS,
  formatDurationMs,
} from '../../services/checkins';
import {
  classifyAudioFile,
  DEFAULT_UPLOAD_LIMITS,
  normalizeUploadMimeType,
  platformKind,
  uploadService,
} from '../../services/uploads';
import { putUploadObject } from '../../utils/cos-put';
import { newIdempotencyKey } from '../../utils/idempotency';
import { newUuid } from '../../utils/uuid';

type RecordPhase =
  | 'idle'
  | 'requesting_permission'
  | 'ready'
  | 'recording'
  | 'paused'
  | 'stopping'
  | 'recorded'
  | 'uploading'
  | 'uploaded'
  | 'permission_denied'
  | 'record_failed'
  | 'upload_failed';

type SymbolPhase = 'idle' | 'recording' | 'paused';

type UploadedAudioItem = {
  localId: string;
  fileId: string;
  sessionId: string;
  durationMs: number;
  durationLabel: string;
  tempPath: string;
};

const PRIVACY_FLAG = 'easyhe_audio_privacy_shown_v1';
const RECORD_MORPH_MS = 280;

function fileSize(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().getFileInfo({
      filePath: path,
      success: (result) => resolve(result.size),
      fail: (error) => reject(new AppError(error.errMsg || '无法读取录音文件', 'FILE_READ_FAILED')),
    });
  });
}

function statusCopy(phase: RecordPhase, required: boolean): {
  statusTitle: string;
  statusDetail: string;
  statusDot: string;
  centerLabel: string;
  pauseEnabled: boolean;
  previewEnabled: boolean;
  symbolPhase: SymbolPhase;
} {
  if (phase === 'recording') {
    return {
      statusTitle: '正在录音',
      statusDetail: '可随时暂停或结束',
      statusDot: 'recording',
      centerLabel: '结束录音',
      pauseEnabled: true,
      previewEnabled: false,
      symbolPhase: 'recording',
    };
  }
  if (phase === 'paused') {
    return {
      statusTitle: '录音已暂停',
      statusDetail: '可继续录音或结束练习',
      statusDot: 'paused',
      centerLabel: '结束录音',
      pauseEnabled: true,
      previewEnabled: false,
      symbolPhase: 'paused',
    };
  }
  if (phase === 'stopping') {
    return {
      statusTitle: '正在结束',
      statusDetail: '请稍候…',
      statusDot: 'recorded',
      centerLabel: '结束录音',
      pauseEnabled: false,
      previewEnabled: false,
      symbolPhase: 'idle',
    };
  }
  if (phase === 'recorded' || phase === 'uploaded') {
    return {
      statusTitle: '录音已完成',
      statusDetail: '点波形图标试听，可重录或继续提交',
      statusDot: phase === 'uploaded' ? 'uploaded' : 'recorded',
      centerLabel: '开始录音',
      pauseEnabled: false,
      previewEnabled: true,
      symbolPhase: 'idle',
    };
  }
  if (phase === 'uploading') {
    return {
      statusTitle: '正在上传',
      statusDetail: '请稍候，上传完成后可提交打卡',
      statusDot: 'uploading',
      centerLabel: '开始录音',
      pauseEnabled: false,
      previewEnabled: true,
      symbolPhase: 'idle',
    };
  }
  if (phase === 'permission_denied') {
    return {
      statusTitle: '麦克风未授权',
      statusDetail: '请在设置中允许使用麦克风',
      statusDot: 'error',
      centerLabel: '去设置',
      pauseEnabled: false,
      previewEnabled: false,
      symbolPhase: 'idle',
    };
  }
  if (phase === 'record_failed' || phase === 'upload_failed') {
    return {
      statusTitle: phase === 'upload_failed' ? '上传失败' : '录音失败',
      statusDetail: '可重试或重新录音',
      statusDot: 'error',
      centerLabel: '开始录音',
      pauseEnabled: false,
      previewEnabled: phase === 'upload_failed',
      symbolPhase: 'idle',
    };
  }
  return {
    statusTitle: '朗读练习',
    statusDetail: required ? '需要录音后才能提交' : '轻点圆形按钮开始',
    statusDot: 'idle',
    centerLabel: '开始录音',
    pauseEnabled: false,
    previewEnabled: false,
    symbolPhase: 'idle',
  };
}

Component({
  properties: {
    activityId: { type: String, value: '' },
    batchId: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
    required: { type: Boolean, value: false },
    /** default：完整朗读录音坞；compose：发表弹层精简面板 */
    variant: { type: String, value: 'default' },
    maxCount: { type: Number, value: 1 },
    minDurationMs: { type: Number, value: DEFAULT_AUDIO_MIN_MS },
    maxDurationMs: { type: Number, value: DEFAULT_AUDIO_MAX_MS },
    importPath: { type: String, value: '' },
    importDurationMs: { type: Number, value: 0 },
  },

  data: {
    phase: 'idle' as RecordPhase,
    purpose: audioCopy.purpose,
    tip: audioCopy.tip,
    elapsedLabel: '0:00',
    durationLabel: '',
    progress: 0,
    previewProgress: 0,
    error: '',
    ownedBatchId: '',
    tempPath: '',
    fileId: '',
    durationMs: 0,
    playing: false,
    imported: false,
    symbolPhase: 'idle' as SymbolPhase,
    statusTitle: '朗读练习',
    statusDetail: '轻点圆形按钮开始',
    statusDot: 'idle',
    centerLabel: '开始录音',
    pauseEnabled: false,
    previewEnabled: false,
    showUploadAction: false,
    uploadActionLabel: '上传录音',
    uploadedItems: [] as UploadedAudioItem[],
  },

  lifetimes: {
    async attached() {
      const ownedBatchId = this.properties.batchId || (await newUuid());
      const host = this.hostState();
      host.recorder = null;
      host.putAbort = null;
      host.tickTimer = null;
      host.startedAt = 0;
      host.elapsedMs = 0;
      host.innerAudio = null;
      host.discardNextStop = false;
      host.recordMorphTimer = null;
      host.previewResumeAt = 0;
      host.pendingCancel = Promise.resolve();
      this.setData({ ownedBatchId });
      this.applyUi('idle');
      if (this.properties.importPath && this.properties.importDurationMs > 0) {
        const durationMs = this.properties.importDurationMs;
        const minMs = Number(this.properties.minDurationMs) || DEFAULT_AUDIO_MIN_MS;
        const maxMs = Number(this.properties.maxDurationMs) || DEFAULT_AUDIO_MAX_MS;
        if (durationMs < minMs || durationMs > maxMs) {
          this.applyUi('ready', {
            error: `录音时长不符合活动要求（${formatDurationMs(minMs)}～${formatDurationMs(maxMs)}），请重录`,
          });
        } else {
          this.applyUi('recorded', {
            tempPath: this.properties.importPath,
            durationMs,
            durationLabel: formatDurationMs(durationMs),
            imported: true,
            previewEnabled: true,
          });
        }
      }
      this.emitChange();
    },
    detached() {
      this.teardown();
    },
  },

  methods: {
    hostState() {
      return this as unknown as {
        recorder: WechatMiniprogram.RecorderManager | null;
        putAbort: (() => void) | null;
        tickTimer: ReturnType<typeof setInterval> | null;
        startedAt: number;
        elapsedMs: number;
        innerAudio: WechatMiniprogram.InnerAudioContext | null;
        discardNextStop: boolean;
        recordMorphTimer: ReturnType<typeof setTimeout> | null;
        previewResumeAt: number;
        /** 串行化 cancel，避免删完立刻再录时 batch 仍占位 */
        pendingCancel: Promise<void>;
      };
    },

    teardown() {
      const host = this.hostState();
      host.discardNextStop = true;
      this.clearRecordMorphTimer();
      this.stopTicker();
      try {
        host.recorder?.stop();
      } catch {
        // ignore
      }
      host.putAbort?.();
      host.putAbort = null;
      if (host.innerAudio) {
        host.innerAudio.stop();
        host.innerAudio.destroy();
        host.innerAudio = null;
      }
    },

    clearRecordMorphTimer() {
      const host = this.hostState();
      if (host.recordMorphTimer) {
        clearTimeout(host.recordMorphTimer);
        host.recordMorphTimer = null;
      }
    },

    startTicker() {
      this.stopTicker();
      const host = this.hostState();
      host.tickTimer = setInterval(() => {
        const elapsed = host.elapsedMs + Date.now() - host.startedAt;
        this.setData({ elapsedLabel: formatDurationMs(elapsed) });
      }, 200);
    },

    stopTicker() {
      const host = this.hostState();
      if (host.tickTimer) {
        clearInterval(host.tickTimer);
        host.tickTimer = null;
      }
    },

    maxAudioCount(): number {
      const n = Number(this.properties.maxCount);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
    },

    uploadedList(): UploadedAudioItem[] {
      return (this.data.uploadedItems || []) as UploadedAudioItem[];
    },

    async cancelUploadSessions(items: Array<{ sessionId?: string }>) {
      const sessionIds = items
        .map((item) => String(item.sessionId || ''))
        .filter(Boolean);
      if (!sessionIds.length) return;
      const host = this.hostState();
      const run = async () => {
        await Promise.all(
          sessionIds.map(async (sessionId) => {
            try {
              await uploadService.cancel(sessionId);
            } catch {
              // best-effort：与附件/视频删除一致，失败不阻塞 UI
            }
          }),
        );
      };
      host.pendingCancel = (host.pendingCancel || Promise.resolve()).then(run, run);
      await host.pendingCancel;
    },

    async waitPendingCancel() {
      const host = this.hostState();
      try {
        await (host.pendingCancel || Promise.resolve());
      } catch {
        // ignore
      }
    },

    /** 从本地上传列表与服务端 batch 队列同时移除 */
    async dropUploadedItems(items: UploadedAudioItem[]) {
      if (!items.length) return;
      const dropIds = new Set(items.map((item) => item.localId));
      const next = this.uploadedList().filter((item) => !dropIds.has(item.localId));
      const last = next[next.length - 1];
      const phase = this.data.phase as RecordPhase;
      if (phase === 'uploaded' || phase === 'idle' || phase === 'ready') {
        this.applyUi(next.length ? 'uploaded' : 'ready', {
          uploadedItems: next,
          tempPath: last?.tempPath || '',
          fileId: last?.fileId || '',
          durationMs: last?.durationMs || 0,
          durationLabel: last?.durationLabel || '',
          previewEnabled: Boolean(last?.tempPath),
          error: '',
        });
      } else {
        this.setData({
          uploadedItems: next,
          fileId: last?.fileId || this.data.fileId,
          durationMs: last?.durationMs || this.data.durationMs,
          durationLabel: last?.durationLabel || this.data.durationLabel,
        });
        this.emitChange();
      }
      await this.cancelUploadSessions(items);
    },

    hasUnsavedAudio(): boolean {
      return ['recording', 'paused', 'stopping', 'recorded', 'uploading', 'upload_failed'].includes(
        this.data.phase,
      );
    },

    emitChange() {
      const phase = this.data.phase as RecordPhase;
      const items = this.uploadedList();
      const uploadedFileIds = items.map((item) => item.fileId).filter(Boolean);
      const busyPhases = ['requesting_permission', 'recording', 'paused', 'stopping', 'recorded', 'uploading'];
      let ready = false;
      if (busyPhases.includes(phase) || phase === 'upload_failed' || phase === 'record_failed') {
        ready = false;
      } else if (this.properties.required) {
        ready = uploadedFileIds.length > 0;
      } else {
        ready = true;
      }
      const last = items[items.length - 1];
      this.triggerEvent('change', {
        ready,
        phase,
        fileId: last?.fileId || this.data.fileId || null,
        uploadedFileIds,
        uploadedItems: items,
        durationMs: last?.durationMs || this.data.durationMs || 0,
        durationLabel: last?.durationLabel || this.data.durationLabel || '',
        hasUnsaved: this.hasUnsavedAudio(),
        hasAudio: items.length > 0 || this.hasUnsavedAudio() || phase === 'uploaded',
      });
    },

    applyUi(phase: RecordPhase, patch: Record<string, unknown> = {}) {
      const ui = statusCopy(phase, Boolean(this.properties.required));
      const nextTempPath = String(patch.tempPath ?? this.data.tempPath ?? '');
      const nextImported = Boolean(patch.imported ?? this.data.imported);
      const merged = {
        phase,
        ...ui,
        uploadActionLabel: phase === 'upload_failed' ? '重试上传' : '上传录音',
        showUploadAction: phase === 'upload_failed' || (phase === 'recorded' && nextImported),
        previewEnabled: Boolean(ui.previewEnabled && nextTempPath),
        ...patch,
      };
      if (patch.previewEnabled === undefined) {
        merged.previewEnabled = Boolean(
          (phase === 'recorded' ||
            phase === 'uploaded' ||
            phase === 'uploading' ||
            phase === 'upload_failed') &&
            nextTempPath,
        );
      }
      if (patch.showUploadAction === undefined) {
        merged.showUploadAction =
          phase === 'upload_failed' || (phase === 'recorded' && nextImported);
      }
      this.setData(merged);
      this.emitChange();
    },

    clearRecording(preserveUploaded = false) {
      const host = this.hostState();
      host.putAbort?.();
      host.putAbort = null;
      host.elapsedMs = 0;
      host.previewResumeAt = 0;
      this.clearRecordMorphTimer();
      this.stopTicker();
      if (host.innerAudio) {
        host.innerAudio.stop();
        host.innerAudio.destroy();
        host.innerAudio = null;
      }
      const previous = this.uploadedList();
      this.applyUi('ready', {
        tempPath: '',
        fileId: '',
        durationMs: 0,
        durationLabel: '',
        elapsedLabel: '0:00',
        progress: 0,
        error: '',
        imported: false,
        playing: false,
        showUploadAction: false,
        uploadedItems: [],
      });
      void this.cancelUploadSessions(preserveUploaded ? previous.filter((item) => !item.fileId) : previous);
    },

    removeUploadedItem(event: WechatMiniprogram.TouchEvent) {
      if (this.properties.disabled) return;
      const localId = String((event.currentTarget.dataset as { id?: string }).id || '');
      if (!localId) return;
      const removed = this.uploadedList().find((item) => item.localId === localId);
      if (!removed) return;
      // 先从本地列表移除并 cancel 服务端会话，释放 batch 占位后再允许重录
      void this.dropUploadedItems([removed]);
    },

    ensureRecorder(): WechatMiniprogram.RecorderManager {
      const host = this.hostState();
      if (host.recorder) return host.recorder;
      const recorder = wx.getRecorderManager();
      recorder.onStart(() => {
        const h = this.hostState();
        h.discardNextStop = false;
        this.clearRecordMorphTimer();
        h.startedAt = Date.now();
        h.elapsedMs = 0;
        this.startTicker();
        this.applyUi('recording', { error: '', elapsedLabel: '0:00', playing: false, previewProgress: 0 });
      });
      recorder.onPause(() => {
        const h = this.hostState();
        h.elapsedMs += Date.now() - h.startedAt;
        this.stopTicker();
        this.applyUi('paused', { elapsedLabel: formatDurationMs(h.elapsedMs) });
      });
      recorder.onResume(() => {
        const h = this.hostState();
        h.startedAt = Date.now();
        this.startTicker();
        this.applyUi('recording');
      });
      recorder.onStop((result) => {
        const h = this.hostState();
        this.stopTicker();
        if (h.discardNextStop) {
          h.discardNextStop = false;
          this.applyUi('ready', {
            tempPath: '',
            fileId: '',
            durationMs: 0,
            durationLabel: '',
            progress: 0,
            error: '',
            showUploadAction: false,
          });
          return;
        }
        const durationMs = Math.max(
          result.duration || h.elapsedMs || Date.now() - (h.startedAt || Date.now()),
          0,
        );
        const minMs = Number(this.properties.minDurationMs) || DEFAULT_AUDIO_MIN_MS;
        this.clearRecordMorphTimer();
        if (!result.tempFilePath || durationMs < minMs) {
          this.applyUi('ready', {
            tempPath: '',
            fileId: '',
            durationMs: 0,
            durationLabel: '',
            elapsedLabel: '0:00',
            error: !result.tempFilePath
              ? '录音未保存，请重试'
              : `录音太短，请重录（至少 ${Math.ceil(minMs / 1000)} 秒）`,
            showUploadAction: false,
          });
          return;
        }
        this.applyUi('stopping', {
          tempPath: result.tempFilePath,
          durationMs,
          durationLabel: formatDurationMs(durationMs),
          elapsedLabel: formatDurationMs(durationMs),
          fileId: '',
          error: '',
          imported: false,
        });
        h.recordMorphTimer = setTimeout(() => {
          h.recordMorphTimer = null;
          this.applyUi('recorded', {
            tempPath: result.tempFilePath,
            durationMs,
            durationLabel: formatDurationMs(durationMs),
            previewEnabled: true,
          });
          void this.uploadRecording(result.tempFilePath, durationMs);
        }, RECORD_MORPH_MS);
      });
      recorder.onError(() => {
        const h = this.hostState();
        if (h.discardNextStop) {
          h.discardNextStop = false;
          this.applyUi('ready', { error: '', tempPath: '', fileId: '', durationMs: 0 });
          return;
        }
        this.clearRecordMorphTimer();
        this.stopTicker();
        this.applyUi('record_failed', { error: '录音失败，请重试' });
      });
      host.recorder = recorder;
      return recorder;
    },

    async maybeShowPrivacy(): Promise<boolean> {
      try {
        if (wx.getStorageSync(PRIVACY_FLAG)) return true;
      } catch {
        // continue
      }
      return new Promise((resolve) => {
        wx.showModal({
          title: audioCopy.privacyTitle,
          content: audioCopy.privacyBody,
          confirmText: '知道了',
          showCancel: false,
          success: () => {
            try {
              wx.setStorageSync(PRIVACY_FLAG, '1');
            } catch {
              // ignore
            }
            resolve(true);
          },
          fail: () => resolve(true),
        });
      });
    },

    togglePause() {
      if (this.properties.disabled || !this.data.pauseEnabled) return;
      const recorder = this.ensureRecorder();
      if (this.data.phase === 'recording') recorder.pause();
      else if (this.data.phase === 'paused') recorder.resume();
    },

    async toggleRecord() {
      if (this.properties.disabled) return;
      const phase = this.data.phase as RecordPhase;
      if (phase === 'stopping' || phase === 'uploading' || phase === 'requesting_permission') return;
      if (phase === 'permission_denied') {
        wx.openSetting({});
        return;
      }
      if (phase === 'recorded' || phase === 'uploaded' || phase === 'upload_failed') {
        this.confirmRerecord();
        return;
      }
      if (phase === 'recording' || phase === 'paused') {
        this.applyUi('stopping');
        this.ensureRecorder().stop();
        return;
      }
      await this.beginRecord();
    },

    onUploadAction() {
      if (this.properties.disabled) return;
      const phase = this.data.phase as RecordPhase;
      if (phase === 'recorded' && this.data.tempPath) {
        void this.uploadRecording(this.data.tempPath, this.data.durationMs);
        return;
      }
      if (phase === 'upload_failed') this.retryUpload();
    },

    cancelRecording() {
      const host = this.hostState();
      host.discardNextStop = true;
      host.putAbort?.();
      host.putAbort = null;
      host.elapsedMs = 0;
      this.clearRecordMorphTimer();
      this.stopTicker();
      try {
        this.ensureRecorder().stop();
      } catch {
        host.discardNextStop = false;
      }
      this.applyUi('ready', {
        tempPath: '',
        fileId: '',
        durationMs: 0,
        durationLabel: '',
        elapsedLabel: '0:00',
        progress: 0,
        error: '',
        showUploadAction: false,
      });
    },

    interruptRecording(): boolean {
      const phase = this.data.phase as RecordPhase;
      if (phase !== 'recording' && phase !== 'paused') return false;
      this.cancelRecording();
      return true;
    },

    confirmRerecord() {
      const atLimit = this.uploadedList().length >= this.maxAudioCount();
      // 已达上限：重录即替换（从上传队列删除旧会话），避免再次 createSession 触发附件超出限制
      const replace = atLimit || this.maxAudioCount() <= 1;
      wx.showModal({
        title: replace ? '重新录音' : '再录一段',
        content: replace
          ? '将删除已上传录音并重新录制，是否继续？'
          : audioCopy.rerecordConfirm,
        success: ({ confirm }) => {
          if (!confirm) return;
          void this.startRerecord(replace);
        },
      });
    },

    async startRerecord(replace: boolean) {
      const host = this.hostState();
      host.putAbort?.();
      host.putAbort = null;
      host.elapsedMs = 0;
      host.previewResumeAt = 0;
      this.clearRecordMorphTimer();
      this.stopTicker();
      if (host.innerAudio) {
        host.innerAudio.stop();
        this.setData({ playing: false });
      }
      const previous = replace ? this.uploadedList() : [];
      this.applyUi('ready', {
        tempPath: '',
        fileId: '',
        durationMs: 0,
        durationLabel: '',
        elapsedLabel: '0:00',
        progress: 0,
        error: '',
        imported: false,
        showUploadAction: false,
        ...(replace ? { uploadedItems: [] as UploadedAudioItem[] } : {}),
      });
      if (previous.length) await this.cancelUploadSessions(previous);
      await this.beginRecord();
    },

    async beginRecord() {
      if (!this.properties.activityId) {
        this.applyUi('record_failed', { error: '缺少活动 ID' });
        return;
      }
      await this.waitPendingCancel();
      await this.maybeShowPrivacy();
      this.applyUi('requesting_permission', { error: '' });
      try {
        const setting = await new Promise<WechatMiniprogram.GetSettingSuccessCallbackResult>((resolve, reject) => {
          wx.getSetting({ success: resolve, fail: reject });
        });
        if (setting.authSetting['scope.record'] === false) {
          this.applyUi('permission_denied', { error: audioCopy.permissionDenied });
          return;
        }
        if (setting.authSetting['scope.record'] !== true) {
          await new Promise<void>((resolve, reject) => {
            wx.authorize({
              scope: 'scope.record',
              success: () => resolve(),
              fail: () => reject(new AppError(audioCopy.permissionDenied, 'PERMISSION_DENIED')),
            });
          });
        }
      } catch {
        this.applyUi('permission_denied', { error: audioCopy.permissionDenied });
        return;
      }

      const maxMs = Math.min(
        Number(this.properties.maxDurationMs) || DEFAULT_AUDIO_MAX_MS,
        DEFAULT_UPLOAD_LIMITS.maxAudioDurationMs,
      );
      try {
        const host = this.hostState();
        if (host.innerAudio) {
          host.innerAudio.stop();
          host.previewResumeAt = 0;
          this.setData({ playing: false });
        }
        // 点击即收缩，不等 onStart
        this.applyUi('ready', {
          error: '',
          tempPath: '',
          fileId: '',
          durationMs: 0,
          durationLabel: '',
          elapsedLabel: '0:00',
          symbolPhase: 'recording',
          centerLabel: '结束录音',
          pauseEnabled: true,
          previewEnabled: false,
          statusTitle: '正在录音',
          statusDetail: '可随时暂停或结束',
          statusDot: 'recording',
          showUploadAction: false,
        });
        this.ensureRecorder().start({
          duration: maxMs,
          sampleRate: 16000,
          numberOfChannels: 1,
          encodeBitRate: 48000,
          format: platformKind() === 'ios' ? 'aac' : 'mp3',
        });
      } catch {
        this.applyUi('record_failed', { error: '无法开始录音，请重试' });
      }
    },

    togglePreview() {
      const path = this.data.tempPath;
      if (!path || !this.data.previewEnabled) return;
      const host = this.hostState();
      if (this.data.playing && host.innerAudio) {
        host.previewResumeAt = host.innerAudio.currentTime || 0;
        host.innerAudio.pause();
        this.setData({ playing: false });
        return;
      }
      if (!host.innerAudio) {
        host.innerAudio = wx.createInnerAudioContext();
        host.innerAudio.onEnded(() => {
          host.previewResumeAt = 0;
          this.setData({ playing: false, previewProgress: 100 });
        });
        host.innerAudio.onStop(() => this.setData({ playing: false }));
        host.innerAudio.onError(() => {
          host.previewResumeAt = 0;
          this.setData({ playing: false, previewProgress: 0, error: '试听失败' });
        });
        host.innerAudio.onTimeUpdate(() => {
          const audio = host.innerAudio;
          if (!audio) return;
          const total = audio.duration || this.data.durationMs / 1000 || 0;
          if (total <= 0) return;
          const ratio = Math.min(100, Math.max(0, ((audio.currentTime || 0) / total) * 100));
          this.setData({ previewProgress: Math.round(ratio) });
        });
      }
      host.innerAudio.src = path;
      if (host.previewResumeAt > 0.2) {
        host.innerAudio.seek(host.previewResumeAt);
      } else {
        this.setData({ previewProgress: 0 });
      }
      host.innerAudio.play();
      this.setData({ playing: true, error: '' });
    },

    async uploadRecording(tempPath: string, durationMs: number) {
      if (!this.properties.activityId) return;
      await this.waitPendingCancel();
      // 再录前若仍占满上限，先从队列腾出槽位（防止删后竞态或漏 cancel）
      const overflow = this.uploadedList().length - this.maxAudioCount() + 1;
      if (overflow > 0) {
        const toDrop = this.uploadedList().slice(0, overflow);
        this.setData({
          uploadedItems: this.uploadedList().slice(overflow),
        });
        await this.cancelUploadSessions(toDrop);
      }
      this.applyUi('uploading', { progress: 10, error: '', fileId: '', showUploadAction: false });
      const host = this.hostState();
      let sessionId = '';
      try {
        const sizeBytes = await fileSize(tempPath);
        if (sizeBytes > DEFAULT_UPLOAD_LIMITS.maxAudioBytes) {
          throw new AppError(
            `单个录音不能超过 ${DEFAULT_UPLOAD_LIMITS.maxAudioBytes / (1024 * 1024)} MB`,
            'VALIDATION_FAILED',
          );
        }
        const classified = await classifyAudioFile(tempPath);
        const mimeType = normalizeUploadMimeType(classified.mimeType);
        const key = await newIdempotencyKey('upload-audio');
        this.setData({ progress: 25 });
        const session = await uploadService.createSession(
          {
            activityId: this.properties.activityId,
            batchId: this.properties.batchId || this.data.ownedBatchId,
            category: 'AUDIO',
            originalName: classified.originalName,
            mimeType,
            sizeBytes,
          },
          key,
        );
        sessionId = session.id || '';
        if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
        this.setData({ progress: 45 });
        // PUT Content-Type 与建会话 MIME 一致（含 audio/webm）
        const putTask = await putUploadObject({
          grant: session.grant,
          filePath: tempPath,
          mimeType,
        });
        host.putAbort = putTask.abort;
        await putTask.promise;
        host.putAbort = null;
        this.setData({ progress: 85 });
        const completed = await uploadService.complete(session.id);
        if (!completed.fileId) throw new AppError('录音确认失败，请重试', 'AUDIO_FILE_INVALID');
        const durationLabel = formatDurationMs(durationMs);
        const nextItems: UploadedAudioItem[] = [
          ...this.uploadedList(),
          {
            localId: await newUuid(),
            fileId: completed.fileId,
            sessionId: session.id,
            durationMs,
            durationLabel,
            tempPath,
          },
        ];
        this.applyUi('uploaded', {
          fileId: completed.fileId,
          progress: 100,
          durationMs,
          durationLabel,
          error: '',
          showUploadAction: false,
          previewEnabled: true,
          uploadedItems: nextItems,
        });
      } catch (error) {
        host.putAbort = null;
        if (sessionId) {
          await this.cancelUploadSessions([{ sessionId }]);
        }
        if (error instanceof AppError && error.code === 'UPLOAD_CANCELED') {
          this.applyUi('ready', { progress: 0, fileId: '', error: '', showUploadAction: false });
          return;
        }
        if (error instanceof AppError && error.code === 'CONFLICT' && /音频容器或时长无效/.test(error.message)) {
          this.applyUi('ready', {
            tempPath: '',
            fileId: '',
            durationMs: 0,
            durationLabel: '',
            progress: 0,
            error: '当前录音格式无法识别，请重新录制',
            showUploadAction: false,
          });
          return;
        }
        this.applyUi('upload_failed', {
          progress: 0,
          fileId: '',
          error: error instanceof AppError ? error.message : audioCopy.uploadFailed,
          showUploadAction: true,
          uploadActionLabel: '重试上传',
          previewEnabled: Boolean(tempPath),
        });
      }
    },

    retryUpload() {
      if (!this.data.tempPath) {
        void this.beginRecord();
        return;
      }
      void this.uploadRecording(this.data.tempPath, this.data.durationMs);
    },

    rerecordImported() {
      if (!this.data.imported || this.properties.disabled) return;
      this.confirmRerecord();
    },
  },
});
