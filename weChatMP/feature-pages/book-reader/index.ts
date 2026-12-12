import { bookService, mapBookError, resolveBookContentUrl } from '../../services/books';
import { ROUTES } from '../../constants/routes';
import { activityService, type Activity } from '../../services/activities';
import {
  audioCopy,
  checkinService,
  CHECKIN_TITLE_MAX,
  mapCheckinError,
  readContentRule,
} from '../../services/checkins';
import { clearReadingAudioHandoff, putReadingAudioHandoff } from '../shared/reading-audio-handoff';
import { uploadReadingAudio } from '../shared/reading-audio-upload';
import { uploadService } from '../../services/uploads';
import { newIdempotencyKey } from '../../utils/idempotency';
import { newUuid } from '../../utils/uuid';
import { AppError } from '../../services/http';
import { harvestSubscribeQuota } from '../../services/reminders';

type Phase = 'idle' | 'recording' | 'paused' | 'recorded' | 'stopping';
type SymbolPhase = 'idle' | 'recording' | 'paused';

const RECORD_MORPH_MS = 280;

const ZOOM_MIN = 1;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.25;
const TEXT_BASE_RPX = 30;
const AUDIO_PRIVACY_FLAG = 'easyhe_audio_privacy_shown_v1';

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function personalDiaryTitle(bookTitle: string): string {
  const raw = bookTitle.trim() ? `阅读《${bookTitle.trim()}》` : '个人读书打卡';
  return Array.from(raw).slice(0, CHECKIN_TITLE_MAX).join('');
}

function touchDistance(
  a: { clientX: number; clientY: number },
  b: { clientX: number; clientY: number },
): number {
  const dx = a.clientX - b.clientX;
  const dy = a.clientY - b.clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

Page({
  data: {
    bookId: '',
    activityId: '',
    title: '',
    loading: true,
    error: '',
    text: '',
    imageUrl: '',
    document: false,
    phase: 'idle' as Phase,
    symbolPhase: 'idle' as SymbolPhase,
    elapsedLabel: '0:00',
    recordLabel: '开始录音',
    recordHint: '',
    recordPath: '',
    recordDurationMs: 0,
    playing: false,
    canResumePreview: false,
    findingActivity: false,
    availableActivities: [] as Activity[],
    showActivityPicker: false,
    showPersonalCheckin: false,
    personalActivityId: '',
    personalLoading: false,
    personalError: '',
    noteText: '',
    batchId: '',
    audioFileId: '',
    audioSessionId: '',
    audioUploading: false,
    audioProgress: 0,
    submitBusy: false,
    submitKey: '',
    zoom: ZOOM_MIN,
    zoomLabel: '100%',
    textFontSize: TEXT_BASE_RPX,
    imageWidthPercent: 100,
    pinching: false,
  },

  recorder: null as WechatMiniprogram.RecorderManager | null,
  ticker: null as ReturnType<typeof setInterval> | null,
  startedAt: 0,
  elapsedMs: 0,
  pinchStartDistance: 0,
  pinchStartZoom: ZOOM_MIN,
  previewAudio: null as WechatMiniprogram.InnerAudioContext | null,
  previewResumeAt: 0,
  recorderActive: true,
  uploadAbort: null as (() => void) | null,
  recordMorphTimer: null as ReturnType<typeof setTimeout> | null,

  onLoad(options: { bookId?: string; activityId?: string }) {
    this.setData({
      bookId: options.bookId || '',
      activityId: options.activityId || '',
    });
    void this.load();
  },

  onShow() { this.recorderActive = true; },

  onHide() {
    this.recorderActive = false;
    this.clearRecordMorphTimer();
    if (this.data.phase === 'recording' || this.data.phase === 'paused' || this.data.phase === 'stopping') {
      this.recorder?.stop();
      this.stopTicker();
      this.setData({
        phase: 'idle',
        symbolPhase: 'idle',
        recordHint: '页面切换已中断录音，请重新录制。',
        elapsedLabel: '0:00',
      });
    }
    if (this.previewAudio && this.data.playing) {
      this.previewResumeAt = this.previewAudio.currentTime || 0;
      this.previewAudio.pause();
      this.setData({ playing: false, canResumePreview: this.previewResumeAt > 0.2 });
    }
  },

  applyZoom(nextZoom: number) {
    const zoom = clampZoom(nextZoom);
    this.setData({
      zoom,
      zoomLabel: `${Math.round(zoom * 100)}%`,
      textFontSize: Math.round(TEXT_BASE_RPX * zoom),
      imageWidthPercent: Math.round(100 * zoom),
    });
  },

  zoomIn() {
    if (this.data.zoom >= ZOOM_MAX) {
      this.applyZoom(ZOOM_MIN);
      return;
    }
    this.applyZoom(this.data.zoom + ZOOM_STEP);
  },

  onContentTouchStart(event: WechatMiniprogram.TouchEvent) {
    if (event.touches.length < 2) return;
    this.pinchStartDistance = touchDistance(event.touches[0], event.touches[1]);
    this.pinchStartZoom = this.data.zoom;
    this.setData({ pinching: true });
  },

  onContentTouchMove(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.pinching || event.touches.length < 2 || this.pinchStartDistance <= 0) return;
    const distance = touchDistance(event.touches[0], event.touches[1]);
    this.applyZoom(this.pinchStartZoom * (distance / this.pinchStartDistance));
  },

  onContentTouchEnd(event: WechatMiniprogram.TouchEvent) {
    if (event.touches.length >= 2) return;
    if (this.data.pinching) this.setData({ pinching: false });
    this.pinchStartDistance = 0;
  },

  onDocZoomChange(event: WechatMiniprogram.CustomEvent<{ zoom: number }>) {
    this.applyZoom(event.detail.zoom);
  },

  onDocPinching(event: WechatMiniprogram.CustomEvent<{ pinching: boolean }>) {
    this.setData({ pinching: Boolean(event.detail.pinching) });
  },

  onUnload() {
    this.recorderActive = false;
    this.uploadAbort?.();
    this.clearRecordMorphTimer();
    void this.cancelPersonalAudioSession();
    if (this.ticker) clearInterval(this.ticker);
    if ((this.data.phase === 'recording' || this.data.phase === 'paused') && this.recorder) {
      this.recorder.stop();
    }
    if (this.previewAudio) {
      this.previewAudio.stop();
      this.previewAudio.destroy();
      this.previewAudio = null;
    }
  },

  async cancelPersonalAudioSession(sessionId?: string) {
    const id = String(sessionId ?? this.data.audioSessionId ?? '');
    if (!id) return;
    try {
      await uploadService.cancel(id);
    } catch {
      // best-effort
    }
  },

  async load() {
    const bookId = this.data.bookId;
    if (!bookId) {
      this.setData({ loading: false, error: '缺少书本 ID' });
      return;
    }
    this.setData({ loading: true, error: '', text: '', imageUrl: '', document: false });
    try {
      const book = await bookService.read(bookId);
      this.setData({ title: book.title, text: book.contentText || '' });
      if (book.contentFile) {
        const mime = book.contentFile.mimeType.toLowerCase();
        const name = book.contentFile.originalName.toLowerCase();
        if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/.test(name)) {
          const access = await bookService.contentAccess(bookId);
          const imageUrl = await new Promise<string>((resolve, reject) => {
            wx.downloadFile({
              url: resolveBookContentUrl(access.url),
              success: ({ statusCode, tempFilePath }) => {
                if (statusCode === 200) resolve(tempFilePath);
                else reject(new Error('图片下载失败'));
              },
              fail: reject,
            });
          });
          this.setData({ imageUrl });
        } else if (mime === 'text/plain' || name.endsWith('.txt')) {
          await this.loadTextFile(bookId);
        } else if (/\.(pdf|doc|docx)$/.test(name) || /pdf|msword|wordprocessingml/.test(mime)) {
          this.setData({ document: true });
        } else {
          throw new Error('暂不支持该文件类型');
        }
      }
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadTextFile(bookId: string) {
    const access = await bookService.contentAccess(bookId);
    await new Promise<void>((resolve, reject) => {
      wx.downloadFile({
        url: resolveBookContentUrl(access.url),
        success: ({ statusCode, tempFilePath }) => {
          if (statusCode !== 200) {
            reject(new Error('正文下载失败'));
            return;
          }
          wx.getFileSystemManager().readFile({
            filePath: tempFilePath,
            encoding: 'utf8',
            success: ({ data }) => {
              this.setData({ text: String(data) });
              resolve();
            },
            fail: reject,
          });
        },
        fail: reject,
      });
    });
  },

  onImageError() {
    this.setData({ imageUrl: '', error: '图片加载失败，请重试' });
  },

  ensureRecorder(): WechatMiniprogram.RecorderManager {
    if (this.recorder) return this.recorder;
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      if (!this.recorderActive) return;
      this.clearRecordMorphTimer();
      this.startedAt = Date.now();
      this.elapsedMs = 0;
      this.setData({
        phase: 'recording',
        symbolPhase: 'recording',
        recordLabel: '结束录音',
        recordHint: '',
      });
      this.startTicker();
    });
    recorder.onPause(() => {
      if (!this.recorderActive) return;
      this.elapsedMs += Date.now() - this.startedAt;
      this.stopTicker();
      this.setData({
        phase: 'paused',
        symbolPhase: 'paused',
        elapsedLabel: clock(this.elapsedMs),
      });
    });
    recorder.onResume(() => {
      if (!this.recorderActive) return;
      this.startedAt = Date.now();
      this.setData({ phase: 'recording', symbolPhase: 'recording' });
      this.startTicker();
    });
    recorder.onStop(({ duration, tempFilePath }) => {
      if (!this.recorderActive) return;
      this.stopTicker();
      const durationMs = duration || this.elapsedMs;
      const nextHint = tempFilePath
        ? '录音已保留'
        : '录音未保存，请重试。';
      const previousSessionId = this.data.audioSessionId;
      // 先外扩回内圆，再切到录完态，让结束动画可见。
      this.setData({
        phase: tempFilePath ? 'stopping' : 'idle',
        symbolPhase: 'idle',
        recordLabel: '结束录音',
        elapsedLabel: clock(durationMs),
        recordPath: tempFilePath || '',
        recordDurationMs: durationMs,
        audioFileId: '',
        audioSessionId: '',
        submitKey: '',
        recordHint: nextHint,
      });
      void this.cancelPersonalAudioSession(previousSessionId);
      this.clearRecordMorphTimer();
      if (!tempFilePath) {
        this.setData({ recordLabel: '开始录音' });
        return;
      }
      this.recordMorphTimer = setTimeout(() => {
        this.recordMorphTimer = null;
        this.setData({
          phase: 'recorded',
          symbolPhase: 'idle',
          recordLabel: '开始录音',
        });
      }, RECORD_MORPH_MS);
    });
    recorder.onError(() => {
      if (!this.recorderActive) return;
      this.clearRecordMorphTimer();
      this.stopTicker();
      this.setData({
        phase: 'idle',
        symbolPhase: 'idle',
        recordLabel: '开始录音',
        recordHint: '录音失败，请重试',
      });
    });
    this.recorder = recorder;
    return recorder;
  },

  startTicker() {
    this.stopTicker();
    this.ticker = setInterval(() => {
      this.setData({ elapsedLabel: clock(this.elapsedMs + Date.now() - this.startedAt) });
    }, 250);
  },

  stopTicker() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  },

  clearRecordMorphTimer() {
    if (this.recordMorphTimer) {
      clearTimeout(this.recordMorphTimer);
      this.recordMorphTimer = null;
    }
  },

  async toggleRecord() {
    if (this.data.phase === 'stopping') return;
    if (this.data.phase === 'recorded') {
      this.rerecord();
      return;
    }
    const recorder = this.ensureRecorder();
    if (this.data.phase === 'recording' || this.data.phase === 'paused') {
      // 点击即外扩回内圆，再等 onStop 落地录音文件。
      this.setData({ phase: 'stopping', symbolPhase: 'idle' });
      recorder.stop();
      return;
    }
    if (!wx.getStorageSync(AUDIO_PRIVACY_FLAG)) {
      const acknowledged = await new Promise<boolean>((resolve) => {
        wx.showModal({
          title: audioCopy.privacyTitle,
          content: audioCopy.privacyBody,
          showCancel: false,
          confirmText: '知道了',
          success: () => resolve(true),
          fail: () => resolve(false),
        });
      });
      if (!acknowledged) return;
      wx.setStorageSync(AUDIO_PRIVACY_FLAG, '1');
    }
    wx.authorize({
      scope: 'scope.record',
      success: () => {
        if (this.previewAudio) this.previewAudio.stop();
        this.elapsedMs = 0;
        // 点击即收缩，不等 onStart，保证内圆→圆角矩形动画立刻可见。
        this.previewResumeAt = 0;
        this.setData({
          symbolPhase: 'recording',
          recordPath: '',
          recordDurationMs: 0,
          elapsedLabel: '0:00',
          playing: false,
          canResumePreview: false,
          recordHint: '',
        });
        recorder.start({
          duration: 600000,
          sampleRate: 16000,
          numberOfChannels: 1,
          encodeBitRate: 48000,
          format: 'aac',
        });
      },
      fail: () => this.setData({ recordHint: '请在设置中允许使用麦克风' }),
    });
  },

  togglePause() {
    if (this.data.phase === 'idle' || this.data.phase === 'stopping' || this.data.phase === 'recorded') return;
    if (this.data.phase === 'recording' && this.recorder) this.recorder.pause();
    else if (this.data.phase === 'paused' && this.recorder) this.recorder.resume();
  },

  ensurePreviewAudio(): WechatMiniprogram.InnerAudioContext {
    if (this.previewAudio) return this.previewAudio;
    const audio = wx.createInnerAudioContext();
    audio.onEnded(() => {
      this.previewResumeAt = 0;
      this.setData({ playing: false, canResumePreview: false });
    });
    audio.onError(() => {
      this.previewResumeAt = 0;
      this.setData({ playing: false, canResumePreview: false, recordHint: '试听失败，请重新录制' });
    });
    this.previewAudio = audio;
    return audio;
  },

  /** 波形图标：点击播放，再点暂停；播放中图标左右循环滑动。 */
  togglePreview() {
    if (!this.data.recordPath) return;
    const audio = this.ensurePreviewAudio();
    if (this.data.playing) {
      this.previewResumeAt = audio.currentTime || 0;
      audio.pause();
      this.setData({
        playing: false,
        canResumePreview: this.previewResumeAt > 0.2,
      });
      return;
    }
    const resumeAt = this.previewResumeAt;
    if (!audio.src) audio.src = this.data.recordPath;
    else if (audio.src !== this.data.recordPath) audio.src = this.data.recordPath;
    if (resumeAt > 0.2) audio.seek(resumeAt);
    else audio.seek(0);
    audio.play();
    this.setData({ playing: true, canResumePreview: false });
  },

  rerecord() {
    if (this.data.audioUploading || this.data.submitBusy) return;
    wx.showModal({
      title: '重新录音',
      content: '重录会替换本次朗读，确定继续吗？',
      success: ({ confirm }) => {
        if (!confirm) return;
        this.previewAudio?.stop();
        this.previewResumeAt = 0;
        this.clearRecordMorphTimer();
        const previousSessionId = this.data.audioSessionId;
        this.setData({
          phase: 'idle',
          symbolPhase: 'idle',
          recordPath: '',
          recordDurationMs: 0,
          elapsedLabel: '0:00',
          recordHint: '',
          playing: false,
          canResumePreview: false,
          audioFileId: '',
          audioSessionId: '',
          submitKey: '',
          showPersonalCheckin: false,
        });
        void this.cancelPersonalAudioSession(previousSessionId);
      },
    });
  },

  async goCheckin() {
    if (this.data.phase === 'recording' || this.data.phase === 'paused') {
      wx.showToast({ title: '请先结束录音', icon: 'none' });
      return;
    }
    if (!this.data.activityId) {
      await this.chooseActivity();
      return;
    }
    this.openCheckin(this.data.activityId);
  },

  async openPersonalCheckin() {
    if (this.data.phase === 'recording' || this.data.phase === 'paused') {
      wx.showToast({ title: '请先结束录音', icon: 'none' });
      return;
    }
    this.setData({ showPersonalCheckin: true, personalError: '' });
    if (!this.data.batchId) this.setData({ batchId: await newUuid() });
  },

  closePersonalCheckin() {
    if (this.data.audioUploading || this.data.submitBusy) return;
    this.setData({ showPersonalCheckin: false });
  },

  onNoteInput(event: WechatMiniprogram.Input) {
    this.setData({ noteText: event.detail.value, submitKey: '' });
  },

  async ensurePersonalContext(): Promise<string> {
    if (this.data.personalActivityId) return this.data.personalActivityId;
    const context = await bookService.personalReadingContext(this.data.bookId);
    this.setData({ personalActivityId: context.activityId });
    return context.activityId;
  },

  async uploadPersonalAudio() {
    if (this.data.audioUploading || this.data.audioFileId || !this.data.recordPath) return;
    if (this.data.recordDurationMs < 3000 || this.data.recordDurationMs > 600000) {
      this.setData({ personalError: '录音需在 3 秒至 10 分钟之间，请重新录制。' });
      return;
    }
    this.setData({ audioUploading: true, audioProgress: 10, personalError: '' });
    try {
      const [activityId, batchId] = await Promise.all([
        this.ensurePersonalContext(),
        this.data.batchId ? Promise.resolve(this.data.batchId) : newUuid(),
      ]);
      this.setData({ batchId });
      const uploaded = await uploadReadingAudio({
        activityId,
        batchId,
        tempPath: this.data.recordPath,
        onProgress: (audioProgress) => this.setData({ audioProgress }),
        onAbortReady: (abort) => { this.uploadAbort = abort; },
      });
      this.setData({
        audioFileId: uploaded.fileId,
        audioSessionId: uploaded.sessionId,
        audioProgress: 100,
        submitKey: '',
      });
    } catch (error) {
      this.setData({
        personalError: error instanceof AppError ? error.message : '录音上传失败，请重试',
        audioFileId: '',
        audioSessionId: '',
        submitKey: '',
      });
    } finally {
      this.uploadAbort = null;
      this.setData({ audioUploading: false });
    }
  },

  async submitPersonalCheckin() {
    if (this.data.submitBusy || this.data.audioUploading) return;
    if (this.data.recordPath && !this.data.audioFileId) {
      this.setData({ personalError: '请先上传本次录音' });
      return;
    }
    const note = this.data.noteText.trim();
    if (!note && !this.data.audioFileId) {
      this.setData({ personalError: '请先录音，或填写阅读感想' });
      return;
    }
    this.setData({ submitBusy: true, personalError: '' });
    try {
      await harvestSubscribeQuota();
      const activityId = await this.ensurePersonalContext();
      const key = this.data.submitKey || await newIdempotencyKey('checkin');
      this.setData({ submitKey: key });
      const fileIds = this.data.audioFileId ? [this.data.audioFileId] : [];
      const result = await checkinService.create({
        activityId,
        bookId: this.data.bookId,
        title: personalDiaryTitle(this.data.title),
        text: note || undefined,
        fileIds: fileIds.length ? fileIds : undefined,
        batchId: fileIds.length ? this.data.batchId : undefined,
      }, key);
      // 已提交到打卡：只清本地引用，勿 cancel 会话
      this.setData({
        showPersonalCheckin: false,
        audioFileId: '',
        audioSessionId: '',
        submitKey: '',
      });
      wx.showToast({ title: '读书打卡成功', icon: 'success' });
      wx.redirectTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(result.id)}` });
    } catch (error) {
      if (!(error instanceof AppError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR'))) {
        this.setData({ submitKey: '' });
      }
      this.setData({ personalError: mapCheckinError(error) });
    } finally {
      this.setData({ submitBusy: false });
    }
  },

  openCheckin(activityId: string) {
    if (this.data.recordPath && this.data.recordDurationMs > 0) {
      putReadingAudioHandoff({
        bookId: this.data.bookId,
        activityId,
        tempPath: this.data.recordPath,
        durationMs: this.data.recordDurationMs,
      });
    }
    wx.navigateTo({
      url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(activityId)}&bookId=${encodeURIComponent(this.data.bookId)}`,
      fail: () => clearReadingAudioHandoff(),
    });
  },

  async chooseActivity() {
    if (this.data.findingActivity) return;
    this.setData({ findingActivity: true });
    try {
      const result = await activityService.list(1, 'PUBLISHED', 50);
      const candidates = result.items.filter((item) => item.type === 'CHECKIN' && item.capabilities?.canSubmit);
      const details = await Promise.all(candidates.map((item) => activityService.get(item.id)));
      const eligible: Activity[] = details.filter((item) => Boolean(readContentRule(item).audio?.enabled));
      if (!eligible.length) {
        wx.showModal({ title: '暂无可用活动', content: '请先加入启用朗读录音的打卡活动。', showCancel: false });
        return;
      }
      this.setData({ availableActivities: eligible, showActivityPicker: true });
    } catch {
      wx.showToast({ title: '活动加载失败，请重试', icon: 'none' });
    } finally {
      this.setData({ findingActivity: false });
    }
  },

  closeActivityPicker() { this.setData({ showActivityPicker: false }); },

  selectActivity(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!this.data.availableActivities.some((item) => item.id === id)) return;
    this.setData({ showActivityPicker: false });
    this.openCheckin(id);
  },

  noop() {},
  openSystemDocument() {
    if (this.data.phase !== 'idle') {
      wx.showModal({ title: '打开系统文档', content: '打开系统文档会结束当前录音，是否继续？',
        success: ({ confirm }) => { if (confirm) { this.recorder?.stop(); void this.openDocumentFile(); } } });
      return;
    }
    void this.openDocumentFile();
  },
  async openDocumentFile() {
    try {
      const access = await bookService.contentAccess(this.data.bookId);
      wx.downloadFile({ url: resolveBookContentUrl(access.url), success: ({ statusCode, tempFilePath }) => {
        if (statusCode !== 200) { wx.showToast({ title: '正文下载失败', icon: 'none' }); return; }
        wx.openDocument({ filePath: tempFilePath, showMenu: false,
          fail: () => wx.showToast({ title: '无法打开该文件', icon: 'none' }) });
      }, fail: () => wx.showToast({ title: '正文下载失败', icon: 'none' }) });
    } catch { wx.showToast({ title: '正文下载失败', icon: 'none' }); }
  },
});
