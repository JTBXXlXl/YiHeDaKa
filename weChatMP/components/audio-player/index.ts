import { DEFAULT_THEME_ICONS } from '../../constants/theme-icons';
import {
  isAccessExpired,
  mapAudioPlayError,
  resolveAudioAccess,
  type HistoryAudio,
} from '../../services/checkin-history';
import { resolveMemberAudioAccess } from '../../services/group-member-checkins';
import { formatDurationMs } from '../../services/checkins';

type PlayPhase = 'idle' | 'loading_url' | 'playing' | 'paused' | 'ended' | 'error' | 'unavailable';

function formatVoiceDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${sec}"`;
}

function voiceBubbleWidth(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  const width = Math.min(420, Math.max(168, 148 + sec * 8));
  return `${width}rpx`;
}

Component({
  properties: {
    themeIcons: { type: Object, value: DEFAULT_THEME_ICONS },
    audio: { type: Object, value: {} },
    disabled: { type: Boolean, value: false },
    /** 隐藏「录音」标题，用于正文下方无分区标签的紧凑展示 */
    hideTitle: { type: Boolean, value: false },
    /** voice：微信语音气泡样式 */
    variant: { type: String, value: 'default' },
    /** M11-FE-01：圈主管理播放时传入，走群录音 access 而非本人 files access */
    groupId: { type: String, value: '' },
    submissionId: { type: String, value: '' },
  },

  data: {
    phase: 'unavailable' as PlayPhase,
    durationLabel: '',
    voiceDurationLabel: '0"',
    bubbleWidth: '168rpx',
    progressLabel: '0:00',
    error: '',
    primaryLabel: '播放',
    visible: false,
  },

  lifetimes: {
    attached() {
      this.applyAudio(this.properties.audio as HistoryAudio | Record<string, never> | null);
    },
    detached() {
      this.destroyAudio();
    },
  },

  observers: {
    audio(value: HistoryAudio | Record<string, never> | null) {
      this.applyAudio(value);
    },
  },

  methods: {
    host(): {
      inner: WechatMiniprogram.InnerAudioContext | null;
      expiresAt: string;
      url: string;
      fileId: string;
      renewing: boolean;
      resumeAtSec: number;
      seekAfterLoad: boolean;
    } {
      return this as unknown as {
        inner: WechatMiniprogram.InnerAudioContext | null;
        expiresAt: string;
        url: string;
        fileId: string;
        renewing: boolean;
        resumeAtSec: number;
        seekAfterLoad: boolean;
      };
    },

    applyAudio(audio: HistoryAudio | Record<string, never> | null | undefined) {
      this.destroyAudio();
      const host = this.host();
      host.expiresAt = '';
      host.url = '';
      host.fileId = '';
      host.renewing = false;
      host.resumeAtSec = 0;
      host.seekAfterLoad = false;
      const summary = audio && 'fileId' in audio ? (audio as HistoryAudio) : null;
      if (!summary || !summary.fileId) {
        this.setData({
          visible: false,
          phase: 'unavailable',
          durationLabel: '',
          voiceDurationLabel: '0"',
          bubbleWidth: '168rpx',
          progressLabel: '0:00',
          error: '',
          primaryLabel: '播放',
        });
        return;
      }
      const canPlay = Boolean(summary.canPlay);
      const durationMs = summary.durationMs || 0;
      this.setData({
        visible: true,
        phase: canPlay ? 'idle' : 'unavailable',
        durationLabel: formatDurationMs(durationMs),
        voiceDurationLabel: formatVoiceDuration(durationMs),
        bubbleWidth: voiceBubbleWidth(durationMs),
        progressLabel: '0:00',
        error: canPlay ? '' : '当前不可播放',
        primaryLabel: canPlay ? '播放' : '不可播放',
      });
      host.fileId = summary.fileId;
    },

    destroyAudio() {
      const host = this.host();
      if (host.inner) {
        try {
          host.inner.stop();
          host.inner.destroy();
        } catch {
          // ignore
        }
        host.inner = null;
      }
    },

    captureResumePosition() {
      const host = this.host();
      const current = host.inner?.currentTime;
      if (typeof current === 'number' && Number.isFinite(current) && current > 0) {
        host.resumeAtSec = current;
      }
    },

    ensureInner(): WechatMiniprogram.InnerAudioContext {
      const host = this.host();
      if (host.inner) return host.inner;
      const inner = wx.createInnerAudioContext();
      inner.onPlay(() => this.setData({ phase: 'playing', primaryLabel: '暂停', error: '' }));
      inner.onPause(() => this.setData({ phase: 'paused', primaryLabel: '继续' }));
      inner.onStop(() => this.setData({ phase: 'ended', primaryLabel: '重播', progressLabel: '0:00' }));
      inner.onEnded(() => {
        host.resumeAtSec = 0;
        this.setData({ phase: 'ended', primaryLabel: '重播' });
      });
      inner.onTimeUpdate(() => {
        const current = Math.floor((inner.currentTime || 0) * 1000);
        this.setData({ progressLabel: formatDurationMs(current) });
      });
      inner.onCanplay(() => {
        if (!host.seekAfterLoad) return;
        host.seekAfterLoad = false;
        const resume = host.resumeAtSec;
        if (resume > 0.2) {
          try {
            inner.seek(resume);
          } catch {
            // ignore seek failures; still play from near start
          }
        }
      });
      inner.onError(async () => {
        if (host.renewing) return;
        this.captureResumePosition();
        if (host.fileId && (isAccessExpired(host.expiresAt, 0) || host.url)) {
          const ok = await this.renewAndPlay(true);
          if (ok) return;
        }
        this.setData({
          phase: 'error',
          primaryLabel: '重试',
          error: '播放失败，点击重试',
        });
      });
      host.inner = inner;
      return inner;
    },

    async fetchAccess(fileId: string): Promise<{ absoluteUrl: string; expiresAt: string }> {
      const groupId = String(this.properties.groupId || '');
      const submissionId = String(this.properties.submissionId || '');
      if (groupId && submissionId) {
        return resolveMemberAudioAccess(groupId, submissionId, fileId);
      }
      return resolveAudioAccess(fileId);
    },

    async renewAndPlay(autoPlay: boolean): Promise<boolean> {
      const host = this.host();
      if (!host.fileId || host.renewing) return false;
      host.renewing = true;
      this.setData({ phase: 'loading_url', primaryLabel: '加载中…', error: '' });
      try {
        const access = await this.fetchAccess(host.fileId);
        host.url = access.absoluteUrl;
        host.expiresAt = access.expiresAt;
        if (!autoPlay) {
          this.setData({ phase: 'idle', primaryLabel: '播放' });
          return true;
        }
        const inner = this.ensureInner();
        host.seekAfterLoad = host.resumeAtSec > 0.2;
        inner.src = host.url;
        inner.play();
        return true;
      } catch (error) {
        this.setData({
          phase: 'error',
          primaryLabel: '重试',
          error: mapAudioPlayError(error),
        });
        return false;
      } finally {
        host.renewing = false;
      }
    },

    async onPrimary() {
      if (this.properties.disabled) return;
      const phase = this.data.phase as PlayPhase;
      if (phase === 'unavailable') return;
      const host = this.host();
      const inner = host.inner;

      if (phase === 'playing' && inner) {
        inner.pause();
        return;
      }
      if (phase === 'paused' && inner) {
        if (isAccessExpired(host.expiresAt)) {
          this.captureResumePosition();
          await this.renewAndPlay(true);
          return;
        }
        inner.play();
        return;
      }
      if (phase === 'loading_url') return;
      if (phase === 'ended') {
        host.resumeAtSec = 0;
      }
      await this.renewAndPlay(true);
    },

    /** 气泡：播放中→停止；其他状态→从头播放 */
    async onBubbleTap() {
      if (this.properties.disabled) return;
      const phase = this.data.phase as PlayPhase;
      if (phase === 'unavailable' || phase === 'loading_url') return;
      const host = this.host();
      const inner = host.inner;

      if (phase === 'playing' && inner) {
        this.captureResumePosition();
        inner.pause();
        return;
      }

      host.resumeAtSec = 0;
      if (inner) {
        try {
          inner.seek(0);
        } catch {
          // ignore
        }
        if (phase === 'paused' || phase === 'ended' || phase === 'error') {
          if (isAccessExpired(host.expiresAt) || !host.url) {
            await this.renewAndPlay(true);
            return;
          }
          inner.play();
          return;
        }
      }
      await this.renewAndPlay(true);
    },

    /** 继续播放：从暂停位置恢复 */
    async onContinue() {
      if (this.properties.disabled) return;
      if ((this.data.phase as PlayPhase) !== 'paused') return;
      const host = this.host();
      const inner = host.inner;
      if (!inner) {
        await this.renewAndPlay(true);
        return;
      }
      if (isAccessExpired(host.expiresAt)) {
        this.captureResumePosition();
        await this.renewAndPlay(true);
        return;
      }
      inner.play();
    },
  },
});
