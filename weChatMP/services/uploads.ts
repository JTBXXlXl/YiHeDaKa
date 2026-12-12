import { request } from './http';

export type UploadCategory = 'IMAGE' | 'DOCUMENT' | 'ARCHIVE' | 'VIDEO' | 'AUDIO';
export type UploadStatus = 'PENDING' | 'UPLOADED' | 'CANCELED' | 'EXPIRED';

export interface UploadCredentials {
  tmpSecretId: string;
  tmpSecretKey: string;
  sessionToken: string;
}

export interface UploadGrant {
  mode: 'local' | 'cos' | 'oss';
  bucket: string;
  region: string;
  objectKey: string;
  expiresAt: string;
  credentials?: UploadCredentials;
  uploadUrl?: string;
  multipart?: boolean;
  partSizeBytes?: number;
  partCount?: number;
}

export interface UploadSession {
  id: string;
  status: UploadStatus;
  objectKey: string;
  expiresAt: string;
  /** Present after successful complete when backend creates file metadata. */
  fileId?: string;
  grant?: UploadGrant;
}

export interface CreateUploadSessionInput {
  /**
   * 打卡等活动附件必填。
   * 个人/圈子书本封面与内容（IMAGE/DOCUMENT）可不传；AUDIO/VIDEO 仍须带活动。
   */
  activityId?: string;
  /** M7-FE-02：反馈截图等；BE-02 以 FEEDBACK_ATTACHMENT 隔离打卡 ACL */
  purpose?: string;
  batchId: string;
  category: UploadCategory;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface UploadLimits {
  maxImageCount: number;
  maxFileCount: number;
  maxVideoCount: number;
  maxAudioCount: number;
  maxImageBytes: number;
  maxFileBytes: number;
  maxVideoBytes: number;
  maxAudioBytes: number;
  maxTotalBytes: number;
  maxVideoDurationSec: number;
  maxAudioDurationMs: number;
}

/** Defaults aligned with M3-PM-01 / M3-BE-01 / M3-BE-04 / M9-PM-01. */
export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxImageCount: 9,
  maxFileCount: 5,
  maxVideoCount: 1,
  maxAudioCount: 1,
  maxImageBytes: 10 * 1024 * 1024,
  maxFileBytes: 50 * 1024 * 1024,
  maxVideoBytes: 100 * 1024 * 1024,
  maxAudioBytes: 10 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  maxVideoDurationSec: 300,
  maxAudioDurationMs: 600_000,
};

export const VIDEO_PART_SIZE_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  /** 客户端可识别，上传前会转成 JPEG（后端会话不接受这些 MIME） */
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

/** 后端 upload.policy 直接接受的图片扩展名 */
export const BACKEND_SAFE_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);

/** 上传会话最终应使用的图片扩展名（按产品要求收敛到 jpg/png） */
export const UPLOAD_IMAGE_TARGET_EXTS = new Set(['jpg', 'jpeg', 'png']);

const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

const AUDIO_MIME: Record<string, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

const FILE_MIME: Record<string, { category: UploadCategory; mime: string }> = {
  pdf: { category: 'DOCUMENT', mime: 'application/pdf' },
  doc: { category: 'DOCUMENT', mime: 'application/msword' },
  docx: {
    category: 'DOCUMENT',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xls: { category: 'DOCUMENT', mime: 'application/vnd.ms-excel' },
  xlsx: {
    category: 'DOCUMENT',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  ppt: { category: 'DOCUMENT', mime: 'application/vnd.ms-powerpoint' },
  pptx: {
    category: 'DOCUMENT',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  txt: { category: 'DOCUMENT', mime: 'text/plain' },
  zip: { category: 'ARCHIVE', mime: 'application/zip' },
};

export function extensionOf(name: string): string {
  const parts = name.split('.');
  return parts.length > 1 ? (parts.pop() || '').toLowerCase() : '';
}

export function classifyUploadFile(name: string, mimeHint?: string): {
  category: UploadCategory;
  mimeType: string;
} | null {
  const extension = extensionOf(name);
  if (IMAGE_MIME[extension]) return { category: 'IMAGE', mimeType: IMAGE_MIME[extension] };
  if (VIDEO_MIME[extension]) {
    if (mimeHint && mimeHint !== VIDEO_MIME[extension] && !(extension === 'mov' && mimeHint === 'video/mp4')) {
      // prefer extension mapping used by backend
    }
    return { category: 'VIDEO', mimeType: VIDEO_MIME[extension] };
  }
  if (AUDIO_MIME[extension]) {
    return { category: 'AUDIO', mimeType: AUDIO_MIME[extension] };
  }
  const file = FILE_MIME[extension];
  if (file) return { category: file.category, mimeType: file.mime };
  // 无扩展名时，允许用 MIME 提示识别图片（相册/相机偶发无后缀）
  if (mimeHint && /^image\//i.test(mimeHint)) {
    return { category: 'IMAGE', mimeType: mimeHint.toLowerCase() };
  }
  return null;
}

/** 图片是否需要在上传前转成 JPEG/PNG（后端或产品不直接接受的格式）。 */
export function needsImageFormatConversion(nameHint?: string, mimeType?: string): boolean {
  const ext = extensionOf(nameHint || '');
  if (ext && !UPLOAD_IMAGE_TARGET_EXTS.has(ext)) return true;
  if (mimeType && !/^image\/(jpeg|png)$/i.test(mimeType)) return true;
  if (!ext) return true;
  return false;
}

function withAudioExtension(raw: string, extension: 'm4a' | 'mp3' | 'aac' | 'webm'): string {
  const base = sanitizeAudioBaseName(raw.split(/[/\\]/).pop() || `recording-${Date.now()}`);
  return `${base}.${extension}`;
}

/** 去掉微信录音临时名里的 `.durationTime=123` 段，避免怪异文件名。 */
export function sanitizeAudioBaseName(name: string): string {
  const raw = (name || '').split(/[/\\]/).pop() || `recording-${Date.now()}`;
  const withoutExt = raw.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt
    .replace(/\.?durationTime=\d+/gi, '')
    .replace(/[=\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || `recording-${Date.now()}`;
}

/**
 * 与后端 UploadPolicy.normalizeMime 对齐：
 * `audio/webm;codecs=opus` → `audio/webm`（大小写不敏感）。
 */
export function normalizeUploadMimeType(mimeType: string): string {
  return String(mimeType || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
}

/** 录音上传允许的裸 MIME（含跨端 WebM）。 */
export const SUPPORTED_AUDIO_MIMES = new Set([
  'audio/mp4',
  'audio/mpeg',
  'audio/aac',
  'audio/webm',
]);

export function isSupportedAudioMime(mimeType: string): boolean {
  return SUPPORTED_AUDIO_MIMES.has(normalizeUploadMimeType(mimeType));
}

/** 打卡附件可选文档扩展名（不含点） */
export const ATTACHMENT_FILE_EXTS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'zip',
] as const;

/**
 * chooseMessageFile.extension 兼容：iOS 需同时带「pdf」与「.pdf」；
 * 安卓/华为过滤大小写不一致时，补大写形式避免列表空白。
 */
export function buildChooseMessageExtensions(exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of exts) {
    const bare = String(raw || '')
      .replace(/^\./, '')
      .trim();
    if (!bare) continue;
    const lower = bare.toLowerCase();
    const upper = bare.toUpperCase();
    out.push(lower, `.${lower}`, upper, `.${upper}`);
  }
  return [...new Set(out)];
}

export function platformKind(): 'ios' | 'android' | 'harmony' | 'other' {
  try {
    const info = wx.getSystemInfoSync();
    const platform = String(info.platform || '').toLowerCase();
    const system = String(info.system || '').toLowerCase();
    const blob = `${platform} ${system}`;
    if (platform === 'ios' || /iphone|ipad|ios/.test(blob)) return 'ios';
    if (/harmony|ohos|openharmony|arkui/.test(blob) || /huawei|honor/.test(blob)) return 'harmony';
    if (platform === 'android' || /android/.test(blob)) return 'android';
    return 'other';
  } catch {
    return 'other';
  }
}

/** 根据文件头识别常见图片容器（无后缀 / 错误后缀时用）。 */
export function sniffImageMime(header: ArrayBuffer | Uint8Array): string | null {
  const bytes = header instanceof Uint8Array ? header : new Uint8Array(header);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 3)) === 'GIF') {
    return 'image/gif';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...bytes.subarray(8, 12)).toLowerCase();
    if (/heic|heif|mif1|msf1/.test(brand)) return 'image/heic';
  }
  return null;
}

export async function sniffImageFile(filePath: string): Promise<string | null> {
  const header = await new Promise<ArrayBuffer>((resolve) => {
    wx.getFileSystemManager().readFile({
      filePath,
      position: 0,
      length: 16,
      success: (result) => resolve(result.data as ArrayBuffer),
      fail: () => resolve(new ArrayBuffer(0)),
    });
  });
  return sniffImageMime(header);
}

/** 按文件头识别微信录音真实容器：真机多为 M4A/ADTS；Windows 开发者工具常为 WebM。 */
export function classifyAudioBytes(
  header: ArrayBuffer | Uint8Array,
  filePath: string,
  mimeHint?: string,
): { originalName: string; mimeType: string } {
  const bytes = header instanceof Uint8Array ? header : new Uint8Array(header);
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, Math.min(end, bytes.length)));
  // EBML / WebM / Matroska — 微信开发者工具 Windows 模拟器常见输出
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { originalName: withAudioExtension(filePath, 'webm'), mimeType: 'audio/webm' };
  }
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') {
    return { originalName: withAudioExtension(filePath, 'm4a'), mimeType: 'audio/mp4' };
  }
  if (bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return { originalName: withAudioExtension(filePath, 'aac'), mimeType: 'audio/aac' };
  }
  if (
    ascii(0, 3) === 'ID3' ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return { originalName: withAudioExtension(filePath, 'mp3'), mimeType: 'audio/mpeg' };
  }
  return classifyAudioPath(filePath, mimeHint);
}

function audioExtensionForMime(
  mimeType: string,
  fallback: 'm4a' | 'mp3' | 'aac' | 'webm' = 'aac',
): 'm4a' | 'mp3' | 'aac' | 'webm' {
  const mime = normalizeUploadMimeType(mimeType);
  if (mime === 'audio/webm') return 'webm';
  if (mime === 'audio/mp4') return 'm4a';
  if (mime === 'audio/mpeg') return 'mp3';
  if (mime === 'audio/aac') return 'aac';
  return fallback;
}

export function classifyAudioPath(filePath: string, mimeHint?: string): {
  originalName: string;
  mimeType: string;
} {
  const raw = filePath.split(/[/\\]/).pop() || `recording-${Date.now()}.aac`;
  const extension = extensionOf(raw);
  const hint = mimeHint ? normalizeUploadMimeType(mimeHint) : '';
  if (AUDIO_MIME[extension]) {
    const mimeType =
      hint && SUPPORTED_AUDIO_MIMES.has(hint) ? hint : AUDIO_MIME[extension];
    return {
      originalName: withAudioExtension(raw, audioExtensionForMime(mimeType, extension as 'm4a' | 'mp3' | 'aac' | 'webm')),
      mimeType,
    };
  }
  if (hint && SUPPORTED_AUDIO_MIMES.has(hint)) {
    return {
      originalName: withAudioExtension(raw, audioExtensionForMime(hint)),
      mimeType: hint,
    };
  }
  return {
    originalName: withAudioExtension(raw, 'aac'),
    mimeType: 'audio/aac',
  };
}

/** 读取录音文件头后再分类，避免扩展名与真实容器不一致导致 complete 409。 */
export async function classifyAudioFile(
  filePath: string,
  mimeHint?: string,
): Promise<{ originalName: string; mimeType: string }> {
  const header = await new Promise<ArrayBuffer>((resolve) => {
    wx.getFileSystemManager().readFile({
      filePath,
      position: 0,
      length: 16,
      success: (result) => resolve(result.data as ArrayBuffer),
      fail: () => resolve(new ArrayBuffer(0)),
    });
  });
  return classifyAudioBytes(header, filePath, mimeHint);
}

export function isValidUploadFileName(name: string): boolean {
  if (!name || name.includes('/') || name.includes('\\')) return false;
  return ![...name].some((char) => (char.codePointAt(0) || 0) < 32);
}

export interface DraftAttachmentLike {
  category: UploadCategory;
  sizeBytes: number;
  status: string;
}

export function validateAttachmentSelection(input: {
  next: { category: UploadCategory; sizeBytes: number; originalName: string; durationSec?: number };
  existing: DraftAttachmentLike[];
  limits?: UploadLimits;
}): string {
  const limits = input.limits || DEFAULT_UPLOAD_LIMITS;
  if (!isValidUploadFileName(input.next.originalName)) return '文件名无效';
  if (!Number.isSafeInteger(input.next.sizeBytes) || input.next.sizeBytes <= 0) return '文件大小无效';

  if (input.next.category === 'VIDEO') {
    if (input.next.sizeBytes > limits.maxVideoBytes) {
      return `单个视频不能超过 ${limits.maxVideoBytes / (1024 * 1024)} MB`;
    }
    if (
      input.next.durationSec !== undefined &&
      (!Number.isFinite(input.next.durationSec) ||
        input.next.durationSec <= 0 ||
        input.next.durationSec > limits.maxVideoDurationSec)
    ) {
      return `视频时长不能超过 ${limits.maxVideoDurationSec} 秒`;
    }
  } else if (input.next.category === 'AUDIO') {
    if (input.next.sizeBytes > limits.maxAudioBytes) {
      return `单个录音不能超过 ${limits.maxAudioBytes / (1024 * 1024)} MB`;
    }
    if (
      input.next.durationSec !== undefined &&
      (!Number.isFinite(input.next.durationSec) ||
        input.next.durationSec <= 0 ||
        input.next.durationSec * 1000 > limits.maxAudioDurationMs)
    ) {
      return `录音时长不能超过 ${Math.floor(limits.maxAudioDurationMs / 1000)} 秒`;
    }
  } else {
    const maxBytes = input.next.category === 'IMAGE' ? limits.maxImageBytes : limits.maxFileBytes;
    if (input.next.sizeBytes > maxBytes) {
      return input.next.category === 'IMAGE'
        ? `单张图片不能超过 ${limits.maxImageBytes / (1024 * 1024)} MB`
        : `单个文件不能超过 ${limits.maxFileBytes / (1024 * 1024)} MB`;
    }
  }

  const active = input.existing.filter((item) => item.status !== 'canceled');
  const imageCount =
    active.filter((item) => item.category === 'IMAGE').length + (input.next.category === 'IMAGE' ? 1 : 0);
  const videoCount =
    active.filter((item) => item.category === 'VIDEO').length + (input.next.category === 'VIDEO' ? 1 : 0);
  const audioCount =
    active.filter((item) => item.category === 'AUDIO').length + (input.next.category === 'AUDIO' ? 1 : 0);
  const fileCount =
    active.filter((item) => item.category !== 'IMAGE' && item.category !== 'VIDEO' && item.category !== 'AUDIO')
      .length +
    (input.next.category !== 'IMAGE' && input.next.category !== 'VIDEO' && input.next.category !== 'AUDIO' ? 1 : 0);

  if (imageCount > limits.maxImageCount) return `图片最多 ${limits.maxImageCount} 张`;
  if (videoCount > limits.maxVideoCount) return `视频最多 ${limits.maxVideoCount} 个`;
  if (audioCount > limits.maxAudioCount) return `录音最多 ${limits.maxAudioCount} 条`;
  if (fileCount > limits.maxFileCount) return `普通文件最多 ${limits.maxFileCount} 个`;

  const total = active.reduce((sum, item) => sum + item.sizeBytes, 0) + input.next.sizeBytes;
  if (total > limits.maxTotalBytes) return `附件合计不能超过 ${limits.maxTotalBytes / (1024 * 1024)} MB`;
  return '';
}

export function attachmentsReady(items: Array<{ status: string }>): boolean {
  if (!items.length) return true;
  return items.every((item) => item.status === 'uploaded');
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function expectedPartCount(sizeBytes: number, partSizeBytes = VIDEO_PART_SIZE_BYTES): number {
  return Math.max(1, Math.ceil(sizeBytes / partSizeBytes));
}

function sessionPayload(input: CreateUploadSessionInput): CreateUploadSessionInput {
  const activityId = (input.activityId || '').trim();
  const purpose = (input.purpose || '').trim();
  const payload: CreateUploadSessionInput = {
    batchId: input.batchId,
    category: input.category,
    originalName: input.originalName,
    // 与后端一致：剥离 codecs 等参数后再建会话
    mimeType: normalizeUploadMimeType(input.mimeType) || input.mimeType,
    sizeBytes: input.sizeBytes,
  };
  if (activityId) payload.activityId = activityId;
  if (purpose) payload.purpose = purpose;
  return payload;
}

export const uploadService = {
  createSession: (input: CreateUploadSessionInput, key: string) =>
    request<UploadSession, CreateUploadSessionInput>({
      path: '/uploads/sessions',
      method: 'POST',
      data: sessionPayload(input),
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  complete: (id: string) =>
    request<UploadSession>({
      path: `/uploads/sessions/${encodeURIComponent(id)}/complete`,
      method: 'POST',
      showErrorToast: false,
    }),
  cancel: (id: string) =>
    request<UploadSession>({
      path: `/uploads/sessions/${encodeURIComponent(id)}/cancel`,
      method: 'POST',
      showErrorToast: false,
    }),
  assembleLocalVideo: (id: string) =>
    request<{ success: boolean }>({
      path: `/uploads/local/${encodeURIComponent(id)}/assemble`,
      method: 'POST',
      showErrorToast: false,
    }),
};
