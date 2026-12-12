import { env } from '../config/env';
import { ROUTES } from '../constants/routes';
import { authStore } from '../stores/auth';
import { logger } from '../utils/logger';

export interface ApiEnvelope<T> {
  code: number | string;
  message: string;
  data: T;
  requestId?: string;
  details?: unknown;
}

type RequestBody = string | WechatMiniprogram.IAnyObject | ArrayBuffer;

/** 微信 typings 未列 PATCH；基础库已支持，M12 群资料更新使用。 */
type HttpMethod = WechatMiniprogram.RequestOption['method'] | 'PATCH';

interface RequestOptions<TBody extends RequestBody> {
  path: string;
  method?: HttpMethod;
  data?: TBody;
  header?: Record<string, string>;
  showErrorToast?: boolean;
  skipAuthRefresh?: boolean;
}

export class AppError extends Error {
  constructor(
    message: string,
    readonly code: number | string = 'UNKNOWN',
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    if (requestId) rememberFailedRequestId(requestId);
  }
}

/** M7-FE-03：供客服上下文附带最近失败 requestId（非敏感） */
let lastFailedRequestId = '';

export function rememberFailedRequestId(requestId: string): void {
  const value = String(requestId || '').trim();
  if (value) lastFailedRequestId = value.slice(0, 80);
}

export function getLastFailedRequestId(): string {
  return lastFailedRequestId;
}

let redirectingToLogin = false;
let refreshPromise: Promise<void> | null = null;

function isExpired(iso: string): boolean {
  return Boolean(iso) && (Date.parse(iso) || 0) <= Date.now() + 5000;
}

async function refreshSession(): Promise<void> {
  if (refreshPromise) return refreshPromise;
  const { refreshToken, refreshExpiresAt } = authStore.getState();
  if (!refreshToken || isExpired(refreshExpiresAt)) throw new AppError('登录状态已失效，请重新登录', 'SESSION_INVALID');
  refreshPromise = request<{ accessToken: string; refreshToken: string; accessExpiresAt: string; refreshExpiresAt: string; user: import('../stores/auth').CurrentUser }, { refreshToken: string }>({
    path: '/auth/refresh', method: 'POST', data: { refreshToken }, showErrorToast: false, skipAuthRefresh: true,
  }).then((session) => {
    authStore.setSession(session.accessToken, session.refreshToken, session.user, session.accessExpiresAt, session.refreshExpiresAt);
  }).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export function isTerminalAuthError(error: unknown): boolean {
  return error instanceof AppError &&
    ['SESSION_INVALID', 'ACCOUNT_DISABLED', 'ACCOUNT_DELETED'].includes(String(error.code));
}

function handleUnauthorized(): void {
  authStore.clearSession();
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  wx.reLaunch({
    url: ROUTES.login,
    complete: () => {
      redirectingToLogin = false;
    },
  });
}

function showError(message: string): void {
  wx.showToast({ title: message, icon: 'none', duration: 2400 });
}

/** wx.request 会把 GET data 里的 undefined 序列化成字面量 "undefined"，导致后端参数校验失败。 */
function omitUndefinedData<TBody extends RequestBody>(data: TBody | undefined): TBody | undefined {
  if (!data || typeof data !== 'object' || ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
    return data;
  }
  const source = data as WechatMiniprogram.IAnyObject;
  const cleaned: WechatMiniprogram.IAnyObject = {};
  Object.keys(source).forEach((key) => {
    const value = source[key];
    if (value !== undefined) cleaned[key] = value;
  });
  return cleaned as TBody;
}

export async function request<TResponse, TBody extends RequestBody = Record<string, unknown>>(
  options: RequestOptions<TBody>,
): Promise<TResponse> {
  if (!options.skipAuthRefresh && authStore.getState().refreshToken && isExpired(authStore.getState().accessExpiresAt)) {
    try { await refreshSession(); } catch (error) {
      if (isTerminalAuthError(error)) handleUnauthorized();
      throw error;
    }
  }
  try {
    return await sendRequest<TResponse, TBody>(options);
  } catch (error) {
    if (error instanceof AppError && error.code === 'SESSION_INVALID' && !options.skipAuthRefresh && authStore.getState().refreshToken) {
      try { await refreshSession(); }
      catch (refreshError) {
        if (isTerminalAuthError(refreshError)) handleUnauthorized();
        throw refreshError;
      }
      try { return await sendRequest<TResponse, TBody>(options); }
      catch (retryError) {
        if (isTerminalAuthError(retryError)) handleUnauthorized();
        throw retryError;
      }
    }
    if (isTerminalAuthError(error) && !options.skipAuthRefresh) handleUnauthorized();
    throw error;
  }
}

function sendRequest<TResponse, TBody extends RequestBody>(options: RequestOptions<TBody>): Promise<TResponse> {
  const accessToken = authStore.getState().accessToken;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...options.header,
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const method = (options.method ?? 'GET') as WechatMiniprogram.RequestOption['method'];
  const url = `${env.apiBaseUrl}${options.path}`;
  const data = omitUndefinedData(options.data);

  if (env.enableDebugLog) {
    const safeHeader = { ...headers };
    if (safeHeader.Authorization) safeHeader.Authorization = 'Bearer [REDACTED]';
    logger.debug('http request', {
      method,
      url,
      path: options.path,
      header: safeHeader,
      // 用户正文、昵称和简介可能进入请求体，不写入调试日志。
    });
  }

  return new Promise<TResponse>((resolve, reject) => {
    wx.request<ApiEnvelope<TResponse>>({
      url,
      method,
      data,
      header: headers,
      timeout: env.requestTimeout,
      success: (response) => {
        const requestId = response.data?.requestId || response.header['x-request-id'] as string | undefined;

        if (response.statusCode < 200 || response.statusCode >= 300) {
          // 安全审核请求可能包含用户内容；错误日志仅保留路径和状态。
          logger.error('http response error', {
            method,
            url,
            path: options.path,
            statusCode: response.statusCode,
            errorCode: response.data?.code,
            requestId: requestId || '',
          });
        } else if (env.enableDebugLog) {
          logger.debug('http response', {
            method,
            url,
            path: options.path,
            statusCode: response.statusCode,
            responseCode: response.data?.code,
            requestId,
          });
        }

        if (response.statusCode === 401) {
          const code = response.data?.code || 'SESSION_INVALID';
          reject(new AppError(response.data?.message || '身份验证失败，请重试', code, requestId));
          return;
        }

        if (response.statusCode < 200 || response.statusCode >= 300) {
          const message = response.data?.message || '服务暂时不可用，请稍后重试';
          if (options.showErrorToast !== false) showError(message);
          reject(new AppError(message, response.data?.code || response.statusCode, requestId, response.data?.details));
          return;
        }

        const envelope = response.data;
        if (envelope.code !== 0 && envelope.code !== '0' && envelope.code !== 'OK') {
          const message = envelope.message || '操作失败，请稍后重试';
          if (options.showErrorToast !== false) showError(message);
          reject(new AppError(message, envelope.code, envelope.requestId || requestId, envelope.details));
          return;
        }

        resolve(envelope.data);
      },
      fail: (error) => {
        const isTimeout = error.errMsg.includes('timeout');
        const message = isTimeout ? '请求超时，请稍后重试' : '网络连接异常，请检查网络';
        logger.error('request failed', { path: options.path, url, method, error: error.errMsg });
        if (options.showErrorToast !== false) showError(message);
        reject(new AppError(message, isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR'));
      },
    });
  });
}

