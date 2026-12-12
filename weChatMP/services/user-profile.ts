import { authStore, CurrentUser } from '../stores/auth';
import { AppError, request } from './http';
import { fileService } from './files';
import { env } from '../config/env';
import { uploadProfileImage } from './profile-media';

export interface UserProfile {
  id: string;
  status: CurrentUser['status'];
  nickname: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

export interface UpdateUserProfileInput {
  nickname?: string;
  avatarUrl?: string | null;
  bio?: string | null;
}

function absolutizeUrl(raw: string): string {
  const url = (raw || '').trim();
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  const origin = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
  return `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
}

function applyLocalUser(profile: UserProfile): CurrentUser {
  const state = authStore.getState();
  const user: CurrentUser = {
    id: profile.id,
    status: profile.status,
    nickname: profile.nickname || undefined,
    avatarUrl: profile.avatarUrl || undefined,
    bio: profile.bio || undefined,
    maskedPhone: state.user?.maskedPhone,
  };
  authStore.setSession(
    state.accessToken,
    state.refreshToken,
    user,
    state.accessExpiresAt,
    state.refreshExpiresAt,
  );
  return user;
}

export function validateProfileDraft(input: {
  nickname: string;
  bio: string;
}): string | null {
  const nickname = (input.nickname || '').trim();
  if (!nickname) return '请填写用户名';
  if (Array.from(nickname).length > 80) return '用户名不能超过 80 个字';
  if (Array.from(input.bio || '').length > 200) return '个人描述不能超过 200 个字';
  return null;
}

export async function resolveAvatarDisplayUrl(fileId: string): Promise<string> {
  const access = await fileService.access(fileId, 'PREVIEW');
  const absolute = absolutizeUrl(access.url || '');
  if (!absolute) throw new AppError('头像地址无效，请重试', 'VALIDATION_FAILED');
  return absolute;
}

function avatarNameHint(path: string): string {
  const raw = (path.split(/[/\\]/).pop() || '').trim();
  if (/\.(jpe?g|png|webp)$/i.test(raw)) return raw;
  return `avatar-${Date.now()}.jpg`;
}

/** chooseAvatar 不带 size；须与本地 PUT 声明的 sizeBytes 一致，否则后端 400。 */
function resolveLocalFileSize(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().getFileInfo({
      filePath,
      success: (result) => resolve(result.size || 0),
      fail: (error) =>
        reject(new AppError(error.errMsg || '无法读取头像文件大小', 'FILE_READ_FAILED')),
    });
  });
}

export async function uploadAvatarImage(input: {
  path: string;
  sizeBytes: number;
}): Promise<{ fileId: string; displayUrl: string }> {
  let sizeBytes = Math.max(0, input.sizeBytes || 0);
  if (sizeBytes <= 1) {
    sizeBytes = await resolveLocalFileSize(input.path);
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new AppError('头像文件无效，请重新选择', 'VALIDATION_FAILED');
  }
  const uploaded = await uploadProfileImage({
    path: input.path,
    sizeBytes,
    nameHint: avatarNameHint(input.path),
    scene: 'avatar',
  });
  const displayUrl = await resolveAvatarDisplayUrl(uploaded.fileId);
  return { fileId: uploaded.fileId, displayUrl };
}

export const userProfileService = {
  get: async (): Promise<UserProfile> => {
    const profile = await request<UserProfile>({
      path: '/me/profile',
      showErrorToast: false,
    });
    applyLocalUser(profile);
    return profile;
  },

  update: async (input: UpdateUserProfileInput): Promise<UserProfile> => {
    const profile = await request<UserProfile, UpdateUserProfileInput>({
      path: '/me/profile',
      method: 'PUT',
      data: input,
      showErrorToast: false,
    });
    applyLocalUser(profile);
    return profile;
  },
};
