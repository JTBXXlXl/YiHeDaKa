import { env } from '../config/env';
import { authStore } from '../stores/auth';
import {
  SigninProgress,
  signinService,
  wsSigninUrl,
} from '../services/signin';

export type ProgressListener = (progress: SigninProgress, source: 'poll' | 'ws') => void;
export type ProgressErrorListener = (message: string) => void;

const POLL_MS = 7000;

/**
 * Prefer WebSocket snapshots; always keep 5–10s HTTP polling as fallback.
 * Access token is only sent inside the auth message, never in the URL.
 */
export function createSigninProgressWatcher(
  sessionId: string,
  onProgress: ProgressListener,
  onError?: ProgressErrorListener,
) {
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let socket: WechatMiniprogram.SocketTask | null = null;
  let lastEventId = '';
  let authenticated = false;

  const clearPoll = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const schedulePoll = () => {
    clearPoll();
    if (stopped) return;
    pollTimer = setTimeout(() => {
      void pollOnce();
    }, POLL_MS);
  };

  const pollOnce = async () => {
    if (stopped) return;
    try {
      const progress = await signinService.progress(sessionId);
      if (!stopped) onProgress(progress, 'poll');
    } catch (error) {
      if (!stopped && onError) {
        onError(error instanceof Error ? error.message : '进度刷新失败');
      }
    } finally {
      schedulePoll();
    }
  };

  const closeSocket = () => {
    authenticated = false;
    if (!socket) return;
    try {
      socket.close({});
    } catch {
      // ignore
    }
    socket = null;
  };

  const connectSocket = () => {
    if (stopped) return;
    const token = authStore.getState().accessToken;
    if (!token) return;
    closeSocket();
    try {
      socket = wx.connectSocket({
        url: wsSigninUrl(env.apiBaseUrl),
        fail: () => {
          socket = null;
        },
      });
    } catch {
      socket = null;
      return;
    }

    socket.onOpen(() => {
      if (stopped || !socket) return;
      socket.send({
        data: JSON.stringify({ type: 'auth', token }),
      });
    });

    socket.onMessage((event) => {
      if (stopped) return;
      let message: {
        type?: string;
        sessionId?: string;
        eventId?: string;
        data?: SigninProgress;
        code?: string;
      };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === 'authenticated') {
        authenticated = true;
        socket?.send({
          data: JSON.stringify({ type: 'subscribe', sessionId }),
        });
        return;
      }
      if (message.type === 'subscribed' && message.data) {
        onProgress(message.data, 'ws');
        return;
      }
      if (message.type === 'progress' && message.data) {
        if (message.eventId && message.eventId === lastEventId) return;
        if (message.eventId) lastEventId = message.eventId;
        onProgress(message.data, 'ws');
        return;
      }
      if (message.type === 'error') {
        if (message.code === 'SESSION_INVALID') {
          closeSocket();
          void pollOnce();
        }
      }
    });

    socket.onClose(() => {
      socket = null;
      authenticated = false;
      if (!stopped) {
        setTimeout(() => connectSocket(), 4000);
      }
    });

    socket.onError(() => {
      closeSocket();
    });
  };

  void pollOnce();
  connectSocket();

  return {
    refreshNow: () => {
      void pollOnce();
    },
    stop: () => {
      stopped = true;
      clearPoll();
      if (socket && authenticated) {
        try {
          socket.send({
            data: JSON.stringify({ type: 'unsubscribe', sessionId }),
          });
        } catch {
          // ignore
        }
      }
      closeSocket();
    },
  };
}
