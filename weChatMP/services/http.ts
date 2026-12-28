import { showToast } from '../utils/ui-overlay';
import { env } from '../config/env';
import { ROUTES } from '../constants/routes';
import { authStore } from '../stores/auth';
import { logger } from '../utils/logger';
import { beginRequestDiagnostic, networkFailureKind } from '../utils/request-diagnostics';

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
  /** Public resources must not inherit stale credentials or refresh a session. */
  anonymous?: boolean;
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
let refreshFlight: { version: number; promise: Promise<void> } | null = null;

export function assertCurrentSession(version: number): void {
  if (!authStore.isCurrentSession(version)) {
    throw new AppError('登录身份已变更，请重新操作', 'SESSION_CHANGED');
  }
}

function isExpired(iso: string): boolean {
  return Boolean(iso) && (Date.parse(iso) || 0) <= Date.now() + 5000;
}

async function refreshSession(version: number): Promise<void> {
  assertCurrentSession(version);
  if (refreshFlight?.version === version) return refreshFlight.promise;
  const { refreshToken, refreshExpiresAt } = authStore.getState();
  if (!refreshToken || isExpired(refreshExpiresAt)) throw new AppError('登录状态已失效，请重新登录', 'SESSION_INVALID');
  const promise = sendRequest<{ accessToken: string; refreshToken: string; accessExpiresAt: string; refreshExpiresAt: string; user: import('../stores/auth').CurrentUser }, { refreshToken: string }>({
    path: '/auth/refresh', method: 'POST', data: { refreshToken }, showErrorToast: false, skipAuthRefresh: true,
  }, version).then((session) => {
    assertCurrentSession(version);
    if (!authStore.rotateSession(version, session.accessToken, session.refreshToken, session.user, session.accessExpiresAt, session.refreshExpiresAt)) {
      throw new AppError('刷新会话身份不一致，请重新登录', 'SESSION_INVALID');
    }
  }).finally(() => {
    if (refreshFlight === flight) refreshFlight = null;
  });
  const flight = { version, promise };
  refreshFlight = flight;
  return promise;
}

export function isTerminalAuthError(error: unknown): boolean {
  return error instanceof AppError &&
    ['SESSION_INVALID', 'ACCOUNT_DISABLED', 'ACCOUNT_DELETED'].includes(String(error.code));
}

function handleUnauthorized(version: number): void {
  if (!authStore.isCurrentSession(version)) return;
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

/** UI/diagnostic failures must not change or prevent a request outcome. */
function bestEffort(effect: () => void): void {
  try { effect(); } catch { /* Toast/logging may be unavailable during teardown. */ }
}

function showError(message: string): void {
  bestEffort(() => showToast({ title: message, icon: 'none', duration: 2400 }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function ownValue(value: Record<string, unknown> | undefined, key: string): unknown {
  return value && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

function responseBody(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) as unknown; } catch { return undefined; }
  }
  return isRecord(value) ? value : undefined;
}

function businessCode(value: unknown): string | number | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

function isSuccessCode(code: unknown): boolean {
  return code === 0 || code === '0' || code === 'OK';
}

function responseRequestId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : undefined;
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
  const version = authStore.getSessionVersion();
  if (options.anonymous) return sendRequest<TResponse, TBody>(options, version);
  try {
    if (!options.skipAuthRefresh && authStore.getState().refreshToken && isExpired(authStore.getState().accessExpiresAt)) {
      await refreshSession(version);
    }
    assertCurrentSession(version);
    const sentToken = authStore.getState().accessToken;
    try {
      const result = await sendRequest<TResponse, TBody>(options, version);
      assertCurrentSession(version);
      return result;
    } catch (error) {
      assertCurrentSession(version);
      if (error instanceof AppError && error.code === 'SESSION_INVALID' && !options.skipAuthRefresh && authStore.getState().refreshToken) {
        // A late 401 for the old token must not rotate already refreshed credentials again.
        if (sentToken === authStore.getState().accessToken) await refreshSession(version);
        assertCurrentSession(version);
        const result = await sendRequest<TResponse, TBody>(options, version);
        assertCurrentSession(version);
        return result;
      }
      throw error;
    }
  } catch (error) {
    assertCurrentSession(version);
    if (isTerminalAuthError(error) && !options.skipAuthRefresh) handleUnauthorized(version);
    throw error;
  }
}

/** Revoke only the captured session after local logout. Never refresh, replay, or update auth state. */
export function revokeSessionWithoutRefresh(accessToken: string): Promise<void> {
  return sendRequest<void, Record<string, unknown>>({
    path: '/auth/logout',
    method: 'POST',
    header: { Authorization: `Bearer ${accessToken}` },
    showErrorToast: false,
  }, authStore.getSessionVersion(), true);
}

function sendRequest<TResponse, TBody extends RequestBody>(options: RequestOptions<TBody>, version: number, revocationOnly = false): Promise<TResponse> {
  assertCurrentSession(version);
  const accessToken = revocationOnly || options.anonymous ? '' : authStore.getState().accessToken;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...options.header,
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (options.anonymous) {
    Object.keys(headers).forEach(key => { if (key.toLowerCase() === 'authorization') delete headers[key]; });
  }

  const method = (options.method ?? 'GET') as WechatMiniprogram.RequestOption['method'];
  const url = `${env.apiBaseUrl}${options.path}`;
  const data = omitUndefinedData(options.data);
  const diagnostic = beginRequestDiagnostic(options.path, method || 'GET', Boolean(accessToken));

  if (env.enableDebugLog) {
    const safeHeader = { ...headers };
    if (safeHeader.Authorization) safeHeader.Authorization = 'Bearer [REDACTED]';
    bestEffort(() => logger.debug('http request', {
      method,
      url,
      path: options.path,
      header: safeHeader,
      // 用户正文、昵称和简介可能进入请求体，不写入调试日志。
    }));
  }

  return new Promise<TResponse>((resolve, reject) => {
    let settled = false;
    let diagnosticStatus: number | undefined;
    let diagnosticCode: number | string | undefined;
    let failureKind: string | undefined;
    const rejectOnce = (error: AppError, toast = true) => {
      if (settled) return;
      settled = true;
      // Settle before any optional UI work, including on asynchronous SDK callbacks.
      reject(error);
      diagnostic?.finish({ statusCode: diagnosticStatus, responseCode: diagnosticCode,
        errorCode: error.code, requestId: error.requestId, failureKind }, true);
      if (toast && options.showErrorToast !== false) showError(error.message);
    };
    const identityChanged = () => {
      if (!revocationOnly && !authStore.isCurrentSession(version)) {
        rejectOnce(new AppError('登录身份已变更，请重新操作', 'SESSION_CHANGED'), false);
        return true;
      }
      return false;
    };
    const invalidResponse = (requestId?: string) => {
      const error = new AppError('服务响应异常，请稍后重试', 'INVALID_RESPONSE', requestId);
      rejectOnce(error);
      bestEffort(() => logger.error('invalid http response', {
        method, path: options.path, errorCode: error.code, requestId: requestId || '',
      }));
    };
    const onFailure = (error: unknown) => {
      if (settled || identityChanged()) return;
      let isTimeout = false;
      try {
        isTimeout = isRecord(error) && typeof error.errMsg === 'string' && /timeout/i.test(error.errMsg);
      } catch { /* Malformed SDK failure payload: use the generic network error. */ }
      const code = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';
      failureKind = networkFailureKind(error);
      const message = isTimeout ? '请求超时，请稍后重试' : '网络连接异常，请检查网络';
      rejectOnce(new AppError(message, code));
      // Do not log untrusted error payloads, which can contain URLs or user data.
      bestEffort(() => logger.error('request failed', { path: options.path, url, method, errorCode: code }));
    };

    try {
      wx.request<RequestBody>({
        url,
        method,
        data,
        header: headers,
        timeout: env.requestTimeout,
        success: (response) => {
          if (settled || identityChanged()) return;
          let requestId: string | undefined;
          try {
            if (!isRecord(response) || !Number.isInteger(response.statusCode) ||
                response.statusCode < 100 || response.statusCode > 599) {
              invalidResponse();
              return;
            }
            const statusCode = response.statusCode;
            diagnosticStatus = statusCode;
            const header = response.header;
            if (isRecord(header)) {
              const key = Object.keys(header).find((name) => name.toLowerCase() === 'x-request-id');
              requestId = key ? responseRequestId(header[key]) : undefined;
            }
            const body = responseBody(response.data);
            requestId = responseRequestId(ownValue(body, 'requestId')) || requestId;
            const code = businessCode(ownValue(body, 'code'));
            diagnosticCode = code;
            const rawMessage = ownValue(body, 'message');
            const message = typeof rawMessage === 'string' ? rawMessage : undefined;

            if (statusCode < 200 || statusCode >= 300) {
              // HTTP status remains authoritative for gateway/empty/malformed errors.
              const errorCode = code !== undefined && !isSuccessCode(code)
                ? code : statusCode === 401 ? 'SESSION_INVALID' : statusCode;
              const error = new AppError(
                message || (statusCode === 401 ? '身份验证失败，请重试' : '服务暂时不可用，请稍后重试'),
                errorCode, requestId, ownValue(body, 'details'),
              );
              rejectOnce(error, statusCode !== 401);
              bestEffort(() => logger.error('http response error', {
                method, url, path: options.path, statusCode, errorCode, requestId: requestId || '',
              }));
              return;
            }

            if (!body || code === undefined || (rawMessage !== undefined && message === undefined)) {
              invalidResponse(requestId);
              return;
            }
            if (!isSuccessCode(code)) {
              rejectOnce(new AppError(message || '操作失败，请稍后重试', code, requestId, ownValue(body, 'details')));
              return;
            }
            // null/false/0/empty collections are valid data; absent/undefined is not.
            const result = ownValue(body, 'data');
            if (result === undefined) {
              invalidResponse(requestId);
              return;
            }
            settled = true;
            resolve(result as TResponse);
            diagnostic?.finish({ statusCode, responseCode: code, requestId,
              itemCount: isRecord(result) && Array.isArray(result.items) ? result.items.length : undefined }, false);
            if (env.enableDebugLog) bestEffort(() => logger.debug('http response', {
              method, url, path: options.path, statusCode, responseCode: code, requestId,
            }));
          } catch {
            // Exceptions from JSON parsing, accessors or future response processing
            // must never escape an asynchronous callback and leave its Promise pending.
            invalidResponse(requestId);
          }
        },
        fail: onFailure,
        complete: () => {
          if (!settled && !identityChanged()) invalidResponse();
        },
      });
    } catch (error) {
      onFailure(error);
    }
  });
}
