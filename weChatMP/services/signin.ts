import { env } from '../config/env';
import { authStore } from '../stores/auth';
import { request, AppError } from './http';
import type { Activity } from './activities';

export type SigninSessionStatus = 'OPEN' | 'CLOSED';
export type SigninSource = 'ONE_TAP' | 'QR';
export type SigninMemberStatus = 'SIGNED' | 'UNSIGNED';
export type SigninMemberFilter = 'ALL' | 'SIGNED' | 'UNSIGNED';

export interface CreateSigninSessionInput {
  title: string;
  startsAt: string;
  endsAt: string;
}

export interface SigninSession {
  id: string;
  activityId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: SigninSessionStatus;
}

export interface SigninResult {
  id: string;
  sessionId: string;
  activityId: string;
  targetDate: string;
  signedAt: string;
  source: SigninSource;
}

export interface SigninQrToken {
  token: string;
  expiresAt: string;
  rotationSeconds: number;
  scene: string;
  qrContent: string;
  miniCodeAssetPath?: string;
  miniCodeAssetExpiresAt?: string;
}

export type SigninScanInput = { token: string } | { scene: string };

const SIGNIN_QR_PREFIX = 'easyhe.signin.v1:';

export function parseSigninScanPayload(raw: string): SigninScanInput | null {
  const text = (raw || '').trim();
  if (!text) return null;
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  if (/^[A-Za-z0-9_-]{22}$/.test(decoded)) return { scene: decoded };
  if (decoded.startsWith(SIGNIN_QR_PREFIX)) {
    const token = decoded.slice(SIGNIN_QR_PREFIX.length).trim();
    return token.length >= 20 ? { token } : null;
  }
  const sceneMatch = decoded.match(/(?:^|[?&])scene=([A-Za-z0-9_-]{22})(?:&|$)/);
  if (sceneMatch) return { scene: sceneMatch[1] };
  if (/^[A-Za-z0-9_-]{1,800}\.[A-Za-z0-9_-]{43}$/.test(decoded)) return { token: decoded };
  return null;
}

export function downloadSigninQrAsset(assetPath: string): Promise<string> {
  const origin = env.apiBaseUrl.replace(/\/api\/v1$/, '');
  const token = authStore.getState().accessToken;
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: `${origin}${assetPath}`,
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (result) => {
        if (result.statusCode === 200) {
          resolve(result.tempFilePath);
          return;
        }
        if (result.statusCode === 401) {
          reject(new AppError('登录状态已失效，请重新登录', 'SESSION_INVALID'));
          return;
        }
        reject(new AppError('签到码下载失败，请重试', 'ASSET_DOWNLOAD_FAILED'));
      },
      fail: () => reject(new AppError('网络异常，签到码下载失败', 'NETWORK_ERROR')),
    });
  });
}

export interface ClosedSigninSession {
  id: string;
  status: 'CLOSED';
  closedAt: string;
}

export interface SigninProgress {
  sessionId: string;
  status: SigninSessionStatus;
  expected: number;
  signed: number;
  unsigned: number;
  completionRate: number;
  updatedAt: string;
}

export interface SigninMember {
  userId: string;
  nickname: string | null;
  status: SigninMemberStatus;
  signedAt: string | null;
  source: SigninSource | null;
}

export interface SigninMembersPage {
  items: SigninMember[];
  total: number;
  page: number;
  pageSize: number;
}

const SESSION_CACHE_PREFIX = 'easyhe_signin_session_';
const DEVICE_ID_KEY = 'easyhe_signin_device_id';

export function validateCreateSession(input: CreateSigninSessionInput, now = Date.now()): string {
  const title = input.title.trim();
  if (Array.from(title).length < 1 || Array.from(title).length > 100) return '场次名称需为 1–100 个字';
  if (!Number.isFinite(Date.parse(input.startsAt)) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(input.startsAt)) {
    return '开始时间无效';
  }
  if (!Number.isFinite(Date.parse(input.endsAt)) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(input.endsAt)) {
    return '结束时间无效';
  }
  const start = Date.parse(input.startsAt);
  const end = Date.parse(input.endsAt);
  if (end <= start) return '结束时间必须晚于开始时间';
  if (end <= now) return '结束时间必须晚于当前时间';
  return '';
}

export function canCreateSigninSession(activity: Activity): boolean {
  return activity.type === 'SIGNIN' && activity.status === 'PUBLISHED' && activity.capabilities.canManage;
}

export function canOneTapSignin(activity: Activity): boolean {
  return activity.type === 'SIGNIN' && activity.status === 'PUBLISHED' && activity.capabilities.canSubmit;
}

export function canHostSigninSession(activity: Activity): boolean {
  return canCreateSigninSession(activity) || activity.capabilities.canViewProgress;
}

export function mapSigninError(error: unknown): string {
  if (!(error instanceof AppError)) return '操作失败，请重试';
  if (error.code === 'ACTIVITY_MEMBERSHIP_REQUIRED') return '请先通过邀请加入本任务';
  if (error.code === 'SIGNIN_TOKEN_INVALID') return '签到码无效，请重新扫码';
  if (error.code === 'SIGNIN_TOKEN_EXPIRED') return '签到码已过期，请让发起人刷新后重试';
  if (error.code === 'SIGNIN_TOKEN_CONSUMED') return '本场已签到，无需重复操作';
  if (error.code === 'RATE_LIMITED') return '操作过于频繁，请稍后再试';
  if (error.code === 'SERVICE_UNAVAILABLE') return '签到服务暂不可用，请稍后重试';
  if (error.code === 'RESOURCE_NOT_FOUND') return '场次不可见、已失效或你不是有效成员';
  if (error.code === 'FORBIDDEN') return '当前身份无权执行此操作';
  if (error.code === 'CONFLICT') return error.message || '场次状态冲突，请刷新后重试';
  if (error.code === 'VALIDATION_FAILED') return error.message || '参数无效，请修正后重试';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '操作失败，请稍后重试';
}

export function shouldRefreshQrToken(error: unknown): boolean {
  return error instanceof AppError && error.code === 'SIGNIN_TOKEN_EXPIRED';
}

export function progressLabel(progress: Pick<SigninProgress, 'signed' | 'expected' | 'unsigned' | 'completionRate'>): string {
  return `已签 ${progress.signed}/${progress.expected} · 未签 ${progress.unsigned} · 完成率 ${progress.completionRate}%`;
}

export function formatCountdown(expiresAt: string, now = Date.now()): string {
  const remainMs = Date.parse(expiresAt) - now;
  if (!Number.isFinite(remainMs) || remainMs <= 0) return '已过期';
  const seconds = Math.ceil(remainMs / 1000);
  return `${seconds} 秒后刷新`;
}

export function msUntilQrRefresh(expiresAt: string, now = Date.now()): number {
  const remain = Date.parse(expiresAt) - now;
  if (!Number.isFinite(remain)) return 0;
  // Refresh slightly before expiry so the displayed code stays valid.
  return Math.max(0, remain - 1500);
}

export function wsSigninUrl(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.replace(/\/$/, '');
  if (trimmed.startsWith('https://')) return `${trimmed.replace(/^https/, 'wss')}/ws/signin`;
  if (trimmed.startsWith('http://')) return `${trimmed.replace(/^http/, 'ws')}/ws/signin`;
  return `${trimmed}/ws/signin`;
}

export const signinSessionCache = {
  load(activityId: string): string {
    try {
      return String(wx.getStorageSync(`${SESSION_CACHE_PREFIX}${activityId}`) || '');
    } catch {
      return '';
    }
  },
  save(activityId: string, sessionId: string): void {
    wx.setStorageSync(`${SESSION_CACHE_PREFIX}${activityId}`, sessionId);
  },
  clear(activityId: string): void {
    try {
      wx.removeStorageSync(`${SESSION_CACHE_PREFIX}${activityId}`);
    } catch {
      // ignore
    }
  },
};

export function getOrCreateDeviceId(): string {
  try {
    const existing = String(wx.getStorageSync(DEVICE_ID_KEY) || '');
    if (/^[A-Za-z0-9_-]{8,80}$/.test(existing)) return existing;
  } catch {
    // fall through
  }
  const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    wx.setStorageSync(DEVICE_ID_KEY, generated);
  } catch {
    // ignore persistence failure; still send ephemeral id
  }
  return generated;
}

export const signinService = {
  createSession: (activityId: string, input: CreateSigninSessionInput, key: string) =>
    request<SigninSession, CreateSigninSessionInput>({
      path: `/activities/${encodeURIComponent(activityId)}/checkin-sessions`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),

  oneTap: (sessionId: string, key: string) =>
    request<SigninResult>({
      path: `/checkin-sessions/${encodeURIComponent(sessionId)}/signin`,
      method: 'POST',
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),

  issueQrToken: (sessionId: string) =>
    request<SigninQrToken>({
      path: `/checkin-sessions/${encodeURIComponent(sessionId)}/qr-token`,
      method: 'POST',
      showErrorToast: false,
    }),

  scan: (input: SigninScanInput, key: string, deviceId?: string) =>
    request<SigninResult, SigninScanInput>({
      path: '/checkin-sessions/scan',
      method: 'POST',
      data: input,
      header: {
        'Idempotency-Key': key,
        ...(deviceId ? { 'X-Device-Id': deviceId } : {}),
      },
      showErrorToast: false,
    }),

  close: (sessionId: string) =>
    request<ClosedSigninSession>({
      path: `/checkin-sessions/${encodeURIComponent(sessionId)}/close`,
      method: 'POST',
      showErrorToast: false,
    }),

  progress: (sessionId: string) =>
    request<SigninProgress>({
      path: `/checkin-sessions/${encodeURIComponent(sessionId)}/progress`,
      showErrorToast: false,
    }),

  members: (sessionId: string, page = 1, status: SigninMemberFilter = 'ALL', pageSize = 20) =>
    request<SigninMembersPage>({
      path: `/checkin-sessions/${encodeURIComponent(sessionId)}/members?page=${page}&pageSize=${pageSize}&status=${status}`,
      showErrorToast: false,
    }),
};
