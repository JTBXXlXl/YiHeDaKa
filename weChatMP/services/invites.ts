import { env } from '../config/env';
import { authStore } from '../stores/auth';
import { AppError, request } from './http';

export type InviteTargetType = 'GROUP' | 'ACTIVITY';
export interface InviteSummary {
  id: string;
  targetType: InviteTargetType;
  targetId: string;
  targetTitle?: string;
  joinPolicy?: 'DIRECT' | 'APPROVAL';
  status: string;
  code?: string;
  expiresAt?: string;
  maxUses?: number | null;
  usedCount?: number;
  requiresGroupMembership?: boolean;
  channelId?: string | null;
  claimId?: string | null;
  inviteId?: string;
}
export interface CreateInviteInput { targetType: InviteTargetType; targetId: string; expiresAt?: string; maxUses?: number; targetUserId?: string }
export interface CardCarrier { inviteId: string; channelId: string; title: string; path: string; expiresAt: string }
export interface LinkCarrier { inviteId: string; channelId: string; urlLink: string; expiresAt: string }
export interface MiniCodeCarrier { inviteId: string; channelId: string; assetPath: string; assetExpiresAt: string }
export interface PosterCarrier {
  inviteId: string;
  channelId: string;
  targetType?: InviteTargetType;
  targetId?: string;
  title: string;
  subtitle: string;
  size: { width: number; height: number };
  qrAssetPath: string;
  assetExpiresAt: string;
  inviteExpiresAt: string;
}
export type InviteInput = { code: string; channelId?: string } | { scene: string };

export function downloadInviteAsset(assetPath: string): Promise<string> {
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
        if (result.statusCode === 404 || result.statusCode === 410 || result.statusCode === 409) {
          reject(new AppError('素材已过期，请重新生成', 'POSTER_ASSET_INVALID'));
          return;
        }
        reject(new AppError('素材下载失败，请重试', 'ASSET_DOWNLOAD_FAILED'));
      },
      fail: () => reject(new AppError('网络异常，素材下载失败', 'NETWORK_ERROR')),
    });
  });
}

export function buildInviteSharePath(code: string, channelId?: string | null): string {
  const trimmed = String(code || '').trim();
  const channel = String(channelId || '').trim();
  const query = `c=${encodeURIComponent(trimmed)}${channel ? `&ch=${encodeURIComponent(channel)}` : ''}`;
  return `pages/invite/index?${query}`;
}

export function parseInviteOptions(options: {
  c?: string;
  code?: string;
  ch?: string;
  scene?: string;
}): InviteInput | null {
  if (options.scene && /^[A-Za-z0-9_-]{22}$/.test(decodeURIComponent(options.scene))) {
    return { scene: decodeURIComponent(options.scene) };
  }
  const raw = options.c || options.code;
  if (raw && /^[A-Za-z0-9_-]{43}$/.test(raw)) {
    return options.ch ? { code: raw, channelId: options.ch } : { code: raw };
  }
  return null;
}
export function inviteStatusText(status: string): string {
  const messages: Record<string, string> = {
    ACTIVE: '邀请可用', PENDING: '加入申请待审核', REJECTED: '加入申请已被拒绝', EXPIRED: '邀请或申请已过期', REVOKED: '邀请已撤销', EXHAUSTED: '邀请使用次数已用完', UNAVAILABLE: '目标暂不可加入', NO_LONGER_MEMBER: '你已不在目标圈子中', WITHDRAWN: '申请已撤回',
  };
  return messages[status] || '邀请状态已变化';
}
export function canJoinInvite(status: string): boolean { return status === 'ACTIVE'; }

export const inviteService = {
  create: (input: CreateInviteInput) => request<InviteSummary, CreateInviteInput>({ path: '/invites', method: 'POST', data: input, showErrorToast: false }),
  resolve: (input: InviteInput) => request<InviteSummary, InviteInput>({ path: 'scene' in input ? '/invites/resolve-scene' : '/invites/resolve', method: 'POST', data: 'scene' in input ? input : { code: input.code }, showErrorToast: false }),
  join: (input: InviteInput) => request<InviteSummary, InviteInput>({ path: 'scene' in input ? '/invites/join-scene' : '/invites/join', method: 'POST', data: input, showErrorToast: false }),
  card: (id: string, code: string) => request<CardCarrier, { code: string }>({ path: `/invites/${encodeURIComponent(id)}/carriers/card`, method: 'POST', data: { code }, showErrorToast: false }),
  link: (id: string, code: string) => request<LinkCarrier, { code: string }>({ path: `/invites/${encodeURIComponent(id)}/carriers/url-link`, method: 'POST', data: { code }, showErrorToast: false }),
  miniCode: (id: string, code: string) => request<MiniCodeCarrier, { code: string }>({ path: `/invites/${encodeURIComponent(id)}/carriers/mini-code`, method: 'POST', data: { code }, showErrorToast: false }),
  poster: (id: string, code: string) => request<PosterCarrier, { code: string }>({ path: `/invites/${encodeURIComponent(id)}/carriers/poster`, method: 'POST', data: { code }, showErrorToast: false }),
};
