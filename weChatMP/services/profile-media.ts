import { env } from '../config/env';
import { AppError } from './http';
import { fileService } from './files';
import { authStore } from '../stores/auth';
import { classifyUploadFile, formatBytes, uploadService } from './uploads';
import { putUploadObject, BinaryPutTask } from '../utils/cos-put';
import { newIdempotencyKey } from '../utils/idempotency';
import { compressForUpload, type CompressScene } from '../utils/media-compress';
import { newUuid } from '../utils/uuid';
import { cachedMedia, mediaCacheGeneration } from '../utils/media-cache';

const COVER_PLACEHOLDER = '/assets/icons/group.svg';
/** 小程序 <image> 不稳妥支持 data: URI；无真实头像时 UI 改显示昵称首字。 */
export const AVATAR_FALLBACK = '/assets/icons/user.svg';

/** 取昵称第一个字（支持中文/emoji）；无昵称时用 fallback。 */
export function avatarNameInitial(name?: string | null, fallback = '读'): string {
  const text = String(name || '').trim();
  const first = Array.from(text)[0];
  return first || fallback;
}

/** 是否为可展示的真实头像地址（排除占位图）。 */
export function isRealAvatarSrc(src?: string | null): boolean {
  const value = String(src || '').trim();
  if (!value) return false;
  if (value === AVATAR_FALLBACK) return false;
  if (value.startsWith('/assets/icons/user')) return false;
  return true;
}

/** 本地替身返回相对路径，需拼成绝对地址才能 downloadFile / 展示。 */
function absolutizeMediaUrl(raw: string): string {
  const url = (raw || '').trim();
  if (!url) return '';
  // 本地文件短链可能由后端用旧的局域网 IP 生成；以当前 API 配置为准。
  if (/^https?:\/\/[^/]+\/api\/v1\/files\/local\//i.test(url)) {
    const origin = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
    return `${origin}${url.slice(url.indexOf('/api/v1/files/local/'))}`;
  }
  if (/^https?:\/\//i.test(url)) return url;
  const origin = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
  return `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** 后端本地存储短链；直接塞给 <image> 会触发 ERR_BLOCKED_BY_RESPONSE。 */
function isLocalFileProxyUrl(url: string): boolean {
  return /\/(?:api\/v1\/)?files\/local\//i.test(url);
}

function guessMediaExt(url: string): string {
  const match = /\.(jpe?g|png|webp|gif)(?:\?|$)/i.exec(url);
  const ext = (match?.[1] || 'jpg').toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

class MediaHttpError extends Error {
  constructor(readonly status: number) { super(`media request failed: ${status}`); }
}

function downloadViaWx(url: string, header: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url,
      header,
      timeout: env.requestTimeout,
      success: (result) => {
        if (result.statusCode === 200 && result.tempFilePath) {
          resolve(result.tempFilePath);
          return;
        }
        reject(new MediaHttpError(result.statusCode));
      },
      fail: (error) => reject(error),
    });
  });
}

/** downloadFile 失败时用 request + 写临时文件兜底（本地替身常见）。 */
function fetchMediaToTempFile(url: string, header: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      header,
      responseType: 'arraybuffer',
      timeout: env.requestTimeout,
      success: (res) => {
        if (res.statusCode !== 200 || !res.data) {
          reject(new MediaHttpError(res.statusCode));
          return;
        }
        const path = `${wx.env.USER_DATA_PATH}/easyhe-image-transfer-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.${guessMediaExt(url)}`;
        wx.getFileSystemManager().writeFile({
          filePath: path,
          data: res.data as ArrayBuffer,
          success: () => resolve(path),
          fail: (error) => reject(error),
        });
      },
      fail: (error) => reject(error),
    });
  });
}

/** 下载到本地临时路径，避免相对路径与本地替身在 <image> 中失败。 */
async function downloadMediaUrl(url: string): Promise<string> {
  const token = authStore.getState().accessToken;
  const authHeader: Record<string, string> = token && !/[?&]token=/.test(url) && url.startsWith(`${env.apiBaseUrl}/`)
    ? { Authorization: `Bearer ${token}` }
    : {};
  try {
    return await downloadViaWx(url, authHeader);
  } catch (firstError) {
    if (isLocalFileProxyUrl(url)) {
      return fetchMediaToTempFile(url, authHeader);
    }
    throw firstError;
  }
}

async function downloadMediaOrRemote(url: string): Promise<string> {
  try {
    return await downloadMediaUrl(url);
  } catch (error) {
    if (!(error instanceof MediaHttpError) && /^https:\/\//i.test(url) && !isLocalFileProxyUrl(url)) return url;
    throw error;
  }
}

function isLocalMiniProgramPath(url: string): boolean {
  return (
    /^wxfile:\/\//i.test(url) ||
    /^http:\/\/tmp\//i.test(url) ||
    /^https:\/\/tmp\//i.test(url) ||
    (url.startsWith('/') && !url.startsWith('/api/') && !url.startsWith('/files/'))
  );
}

/** 后端偶发直接返回 fileId（非 URL），需先换 PREVIEW 短链。 */
function looksLikeFileId(value: string): boolean {
  const text = (value || '').trim();
  if (!text || text.includes('/') || /^https?:\/\//i.test(text) || text.startsWith('data:')) {
    return false;
  }
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text) ||
    /^[0-9a-zA-Z_-]{16,}$/.test(text)
  );
}

/**
 * 将远端媒体 URL 转成 <image> 可用的本地路径。
 * 本地替身 `/files/local/...` 直接塞给 image 会触发 ERR_BLOCKED_BY_RESPONSE。
 */
export async function resolveRemoteMediaSrc(raw: string | null | undefined): Promise<string> {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isLocalMiniProgramPath(trimmed)) return trimmed;
  const absolute = absolutizeMediaUrl(trimmed);
  if (!absolute) return '';
  if (isLocalMiniProgramPath(absolute)) return absolute;
  try {
    // Local signed URLs rotate; authorize by file ID before reusing saved bytes.
    const fileId = isLocalFileProxyUrl(absolute) ? extractFileIdFromUrl(absolute) : '';
    if (fileId && authStore.getState().isAuthenticated) return await resolvePreviewMedia(fileId);
    // Full URL is deliberate: external signed URLs may represent different variants.
    const userId = authStore.getState().user?.id;
    return await cachedMedia(userId ? `${env.apiBaseUrl}:${userId}` : '', absolute, () => downloadMediaOrRemote(absolute));
  } catch (error) {
    if (error instanceof MediaHttpError) return '';
    // COS/CDN https 可直出；本地替身绝不能回退成远程 URL
    if (/^https:\/\//i.test(absolute) && !isLocalFileProxyUrl(absolute)) return absolute;
    return '';
  }
}

/** 从 URL 路径中尽量抠出 fileId（兼容 /files/:id/...）。 */
function extractFileIdFromUrl(raw: string): string {
  const text = (raw || '').trim();
  const match = /\/files\/(?:local\/)?([0-9a-fA-F-]{16,}|[0-9a-zA-Z_-]{16,})(?:\/|\?|$)/.exec(text);
  return match?.[1] || '';
}

/**
 * 统一解析用户头像：支持短链 URL / fileId。
 * 资料与动态里的 avatarUrl 经常是 fileId，不能直接塞给 <image>。
 */
export async function resolveUserAvatarSrc(raw: string | null | undefined): Promise<string> {
  const trimmed = (raw || '').trim();
  // 无真实头像时返回空串，由 UI 显示昵称首字；勿把 user.svg 塞进 <image>
  if (!trimmed) return '';
  if (!isRealAvatarSrc(trimmed)) return '';
  if (isLocalMiniProgramPath(trimmed)) return trimmed;

  const tryAccessAndDownload = async (fileId: string): Promise<string> => {
    if (!authStore.getState().isAuthenticated) return '';
    const id = (fileId || '').trim();
    if (!id) return '';
    return resolvePreviewMedia(id);
  };

  try {
    if (looksLikeFileId(trimmed)) {
      const src = await tryAccessAndDownload(trimmed);
      if (src) return src;
    } else {
      const src = await resolveRemoteMediaSrc(trimmed);
      if (src) return src;
      const embeddedId = extractFileIdFromUrl(trimmed);
      if (embeddedId) {
        const viaId = await tryAccessAndDownload(embeddedId);
        if (viaId) return viaId;
      }
    }
  } catch {
    // fall through
  }

  // 下载失败后不要把 /files/local 短链或占位 SVG 交给 <image>
  return '';
}

/** 从接口原始字段里拾取头像（兼容 camel / snake / fileId 别名）。 */
export function pickAvatarRaw(input: Record<string, unknown> | null | undefined): string {
  if (!input || typeof input !== 'object') return '';
  const keys = [
    'avatarUrl',
    'avatar_url',
    'authorAvatarUrl',
    'author_avatar_url',
    'avatarFileId',
    'avatar_file_id',
    'ownerAvatarUrl',
    'owner_avatar_url',
  ];
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** 通过短期 PREVIEW URL 展示封面/概述图；失败返回占位。 */
export async function resolvePreviewUrl(fileId: string | null | undefined): Promise<string> {
  const id = (fileId || '').trim();
  if (!id || !authStore.getState().isAuthenticated) return COVER_PLACEHOLDER;
  try {
    const src = await resolvePreviewMedia(id);
    return src || COVER_PLACEHOLDER;
  } catch {
    return COVER_PLACEHOLDER;
  }
}

const previewPending = new Map<string, Promise<string>>();

/** Re-authorize on each use, but keep downloaded bytes keyed by immutable file ID. */
function resolvePreviewMedia(id: string): Promise<string> {
  const { user, accessToken } = authStore.getState();
  const generation = mediaCacheGeneration();
  const key = JSON.stringify([user?.id, accessToken, generation, id]);
  const existing = previewPending.get(key);
  if (existing) return existing;
  const task = (async () => {
    const access = await fileService.access(id, 'PREVIEW');
    if (authStore.getState().user?.id !== user?.id || mediaCacheGeneration() !== generation) return '';
    if (!access.url) return '';
    return cachedMedia(user?.id ? `${env.apiBaseUrl}:${user.id}` : '', `preview:${id}`,
      () => downloadMediaOrRemote(absolutizeMediaUrl(access.url)));
  })();
  previewPending.set(key, task);
  void task.finally(() => { if (previewPending.get(key) === task) previewPending.delete(key); }).catch(() => undefined);
  return task;
}

export function isCoverPlaceholder(url: string): boolean {
  return !url || url === COVER_PLACEHOLDER;
}

export { COVER_PLACEHOLDER, formatBytes };

/** 上传资料图（可不带 activityId）；返回 fileId。 */
export async function uploadProfileImage(input: {
  path: string;
  sizeBytes: number;
  nameHint?: string;
  activityId?: string;
  scene?: CompressScene;
  onProgress?: (percent: number) => void;
}): Promise<{ fileId: string; putTask: BinaryPutTask | null }> {
  input.onProgress?.(4);
  const compressed = await compressForUpload({
    path: input.path,
    sizeBytes: input.sizeBytes,
    nameHint: input.nameHint,
    category: 'IMAGE',
    scene: input.scene || 'cover',
  });
  const name = (
    compressed.nameHint ||
    input.nameHint ||
    compressed.path.split('/').pop() ||
    `cover-${Date.now()}.jpg`
  ).trim();
  const classified = classifyUploadFile(name);
  if (!classified || classified.category !== 'IMAGE') {
    throw new AppError('封面仅支持 JPEG / PNG / WebP', 'VALIDATION_FAILED');
  }
  if (compressed.sizeBytes > 10 * 1024 * 1024) {
    throw new AppError('封面不能超过 10 MB', 'VALIDATION_FAILED');
  }
  input.onProgress?.(8);
  const key = await newIdempotencyKey('profile-image');
  const batchId = await newUuid();
  const session = await uploadService.createSession(
    {
      activityId: input.activityId || undefined,
      batchId,
      category: 'IMAGE',
      originalName: name,
      mimeType: classified.mimeType,
      sizeBytes: Math.max(1, compressed.sizeBytes),
    },
    key,
  );
  if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
  input.onProgress?.(35);
  const putTask = await putUploadObject({
    grant: session.grant,
    filePath: compressed.path,
    mimeType: classified.mimeType,
  });
  await putTask.promise;
  input.onProgress?.(85);
  const completed = await uploadService.complete(session.id);
  if (!completed.fileId) throw new AppError('上传完成但未返回文件 ID', 'UPLOAD_FILE_MISSING');
  input.onProgress?.(100);
  return { fileId: completed.fileId, putTask: null };
}

export type OverviewMediaUploadResult = {
  fileId: string;
  sessionId: string;
};

/** 上传概述媒体（图片可不带 activityId；视频/音频需 activityId）。 */
export async function uploadOverviewMedia(input: {
  path: string;
  sizeBytes: number;
  nameHint?: string;
  activityId?: string;
}): Promise<OverviewMediaUploadResult> {
  const nameHint = (input.nameHint || input.path.split('/').pop() || `media-${Date.now()}.jpg`).trim();
  const pre = classifyUploadFile(nameHint);
  if (!pre) throw new AppError('不支持的媒体类型', 'VALIDATION_FAILED');
  const compressed = await compressForUpload({
    path: input.path,
    sizeBytes: input.sizeBytes,
    nameHint,
    category: pre.category,
    mimeType: pre.mimeType,
    scene: pre.category === 'VIDEO' ? 'overview' : 'overview',
  });
  const name = (compressed.nameHint || nameHint).trim();
  const classified = classifyUploadFile(name) || pre;
  if (
    (classified.category === 'VIDEO' || classified.category === 'AUDIO') &&
    !(input.activityId || '').trim()
  ) {
    throw new AppError('视频/音频需在活动创建后编辑上传', 'VALIDATION_FAILED');
  }
  const key = await newIdempotencyKey('overview-media');
  const batchId = await newUuid();
  let sessionId = '';
  try {
    const session = await uploadService.createSession(
      {
        activityId: input.activityId || undefined,
        batchId,
        category: classified.category,
        originalName: name,
        mimeType: classified.mimeType,
        sizeBytes: Math.max(1, compressed.sizeBytes),
      },
      key,
    );
    sessionId = session.id || '';
    if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
    const putTask = await putUploadObject({
      grant: session.grant,
      filePath: compressed.path,
      mimeType: classified.mimeType,
    });
    await putTask.promise;
    const completed = await uploadService.complete(session.id);
    if (!completed.fileId) throw new AppError('上传完成但未返回文件 ID', 'UPLOAD_FILE_MISSING');
    return { fileId: completed.fileId, sessionId: session.id };
  } catch (error) {
    if (sessionId) {
      try {
        await uploadService.cancel(sessionId);
      } catch {
        // best-effort
      }
    }
    throw error;
  }
}
