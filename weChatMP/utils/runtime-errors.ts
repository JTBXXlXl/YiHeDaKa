/**
 * M8-FE-01：轻量运行时错误计数，供灰度观测 / 真机抽检。
 * 不落用户正文、不落 token；仅本地累计。
 */

const STORAGE_KEY = 'easyhe_runtime_error_stats_v1';

export interface RuntimeErrorStats {
  jsError: number;
  unhandledRejection: number;
  lastAt: string;
  lastMessage: string;
}

type ErrorWx = {
  onError?: (listener: (message: string) => void) => void;
  onUnhandledRejection?: (listener: (res: { reason: unknown }) => void) => void;
};

const errorWx = wx as unknown as ErrorWx;

function readStats(): RuntimeErrorStats {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY) as RuntimeErrorStats | '';
    if (raw && typeof raw === 'object') {
      return {
        jsError: Number(raw.jsError) || 0,
        unhandledRejection: Number(raw.unhandledRejection) || 0,
        lastAt: String(raw.lastAt || ''),
        lastMessage: String(raw.lastMessage || '').slice(0, 200),
      };
    }
  } catch {
    // ignore
  }
  return { jsError: 0, unhandledRejection: 0, lastAt: '', lastMessage: '' };
}

function writeStats(stats: RuntimeErrorStats) {
  try {
    wx.setStorageSync(STORAGE_KEY, stats);
  } catch {
    // ignore
  }
}

function bump(kind: 'jsError' | 'unhandledRejection', message: string) {
  const stats = readStats();
  stats[kind] += 1;
  stats.lastAt = new Date().toISOString();
  stats.lastMessage = (message || '').slice(0, 200);
  writeStats(stats);
}

export function getRuntimeErrorStats(): RuntimeErrorStats {
  return readStats();
}

export function bindRuntimeErrorListeners(): void {
  try {
    errorWx.onError?.((message) => {
      bump('jsError', String(message || 'unknown'));
    });
  } catch {
    // ignore
  }
  try {
    errorWx.onUnhandledRejection?.((res) => {
      const reason = res?.reason;
      const message =
        typeof reason === 'string'
          ? reason
          : reason && typeof reason === 'object' && 'message' in reason
            ? String((reason as { message?: string }).message || 'rejection')
            : 'unhandledRejection';
      bump('unhandledRejection', message);
    });
  } catch {
    // ignore
  }
}
