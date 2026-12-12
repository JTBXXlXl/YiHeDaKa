import type { UploadCategory } from '../services/uploads';
import {
  classifyUploadFile,
  extensionOf,
  needsImageFormatConversion,
  sniffImageFile,
} from '../services/uploads';

/** 上传场景：决定图片质量 / 视频码率等压缩档位。 */
export type CompressScene =
  | 'avatar'
  | 'cover'
  | 'feed'
  | 'feedback'
  | 'bookCover'
  | 'bookContent'
  | 'overview'
  | 'video'
  | 'audio'
  | 'document'
  | 'default';

export interface CompressInput {
  path: string;
  sizeBytes: number;
  /** 优先使用；缺省时按 nameHint / path 推断 */
  category?: UploadCategory;
  nameHint?: string;
  mimeType?: string;
  scene?: CompressScene;
  /** 视频原始时长（秒），仅透传，不参与压缩算法 */
  durationSec?: number;
}

export interface CompressResult {
  path: string;
  sizeBytes: number;
  originalSizeBytes: number;
  compressed: boolean;
  mimeType?: string;
  nameHint?: string;
  /** 压缩失败或跳过时的原因（调试用，不上报） */
  reason?: string;
}

interface ImageProfile {
  quality: number;
  /** 小于该体积不再压缩（字节） */
  skipBelowBytes: number;
}

interface VideoProfile {
  quality: 'low' | 'medium' | 'high';
  bitrate: number;
  fps: number;
  resolution: number;
  skipBelowBytes: number;
}

const IMAGE_PROFILES: Record<CompressScene, ImageProfile> = {
  avatar: { quality: 70, skipBelowBytes: 120 * 1024 },
  cover: { quality: 75, skipBelowBytes: 200 * 1024 },
  feed: { quality: 70, skipBelowBytes: 180 * 1024 },
  feedback: { quality: 70, skipBelowBytes: 180 * 1024 },
  bookCover: { quality: 80, skipBelowBytes: 200 * 1024 },
  bookContent: { quality: 78, skipBelowBytes: 250 * 1024 },
  overview: { quality: 75, skipBelowBytes: 200 * 1024 },
  video: { quality: 72, skipBelowBytes: 200 * 1024 },
  audio: { quality: 72, skipBelowBytes: 200 * 1024 },
  document: { quality: 72, skipBelowBytes: 200 * 1024 },
  default: { quality: 72, skipBelowBytes: 200 * 1024 },
};

const VIDEO_PROFILES: Record<'default' | 'feed' | 'overview', VideoProfile> = {
  default: { quality: 'medium', bitrate: 1600, fps: 30, resolution: 0.8, skipBelowBytes: 2 * 1024 * 1024 },
  feed: { quality: 'medium', bitrate: 1400, fps: 30, resolution: 0.75, skipBelowBytes: 1.5 * 1024 * 1024 },
  overview: { quality: 'medium', bitrate: 1600, fps: 30, resolution: 0.8, skipBelowBytes: 2 * 1024 * 1024 },
};

/** 已高度压缩或无法在小程序内再压的扩展名（通用文件直接透传）。 */
const PASS_THROUGH_EXTS = new Set([
  'zip',
  'rar',
  '7z',
  'gz',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'mp3',
  'm4a',
  'aac',
  'wav',
  'webm',
  'ogg',
]);

export function inferCompressCategory(input: CompressInput): UploadCategory | null {
  if (input.category) return input.category;
  const name = (input.nameHint || input.path.split(/[/\\]/).pop() || '').trim();
  const classified = classifyUploadFile(name, input.mimeType);
  return classified?.category || null;
}

export function resolveImageProfile(scene: CompressScene = 'default'): ImageProfile {
  return IMAGE_PROFILES[scene] || IMAGE_PROFILES.default;
}

export function resolveVideoProfile(scene: CompressScene = 'default'): VideoProfile {
  if (scene === 'feed') return VIDEO_PROFILES.feed;
  if (scene === 'overview') return VIDEO_PROFILES.overview;
  return VIDEO_PROFILES.default;
}

export function shouldSkipImageCompress(sizeBytes: number, scene: CompressScene = 'default'): boolean {
  const profile = resolveImageProfile(scene);
  return sizeBytes > 0 && sizeBytes < profile.skipBelowBytes;
}

export function shouldPassThroughFile(nameHint?: string, category?: UploadCategory | null): boolean {
  if (category === 'DOCUMENT' || category === 'ARCHIVE' || category === 'AUDIO') return true;
  const ext = extensionOf(nameHint || '');
  return Boolean(ext && PASS_THROUGH_EXTS.has(ext));
}

export function getLocalFileSize(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().getFileInfo({
      filePath,
      success: (result) => resolve(Math.max(0, Number(result.size) || 0)),
      fail: (error) => reject(error),
    });
  });
}

function passthrough(input: CompressInput, reason: string): CompressResult {
  return {
    path: input.path,
    sizeBytes: Math.max(0, input.sizeBytes || 0),
    originalSizeBytes: Math.max(0, input.sizeBytes || 0),
    compressed: false,
    mimeType: input.mimeType,
    nameHint: input.nameHint,
    reason,
  };
}

function compressImageFile(input: CompressInput, scene: CompressScene): Promise<CompressResult> {
  const originalSize = Math.max(0, input.sizeBytes || 0);
  const mustConvert = needsImageFormatConversion(input.nameHint, input.mimeType);
  // 小图可跳过体积压缩，但 HEIC/BMP/GIF/WebP 等仍必须转成 JPEG/PNG
  if (!mustConvert && shouldSkipImageCompress(originalSize, scene)) {
    return Promise.resolve(passthrough(input, 'image-small-skip'));
  }
  if (typeof wx.compressImage !== 'function') {
    if (mustConvert) {
      return Promise.resolve({
        ...passthrough(input, 'compressImage-unsupported-format'),
        // 无转换能力时仍改名提示，避免以 heic 等扩展名申请会话
        mimeType: 'image/jpeg',
        nameHint: preferJpegName(input.nameHint || input.path),
      });
    }
    return Promise.resolve(passthrough(input, 'compressImage-unsupported'));
  }
  const profile = resolveImageProfile(scene);
  return new Promise((resolve) => {
    wx.compressImage({
      src: input.path,
      quality: mustConvert ? Math.min(profile.quality, 85) : profile.quality,
      success: async (result) => {
        try {
          const nextPath = result.tempFilePath || input.path;
          const nextSize = await getLocalFileSize(nextPath).catch(() => originalSize);
          // 仅做体积优化且压缩后更大 → 沿用原图；格式转换场景必须落成 JPEG
          if (
            !mustConvert &&
            nextSize > 0 &&
            originalSize > 0 &&
            nextSize >= originalSize
          ) {
            resolve(passthrough(input, 'image-no-gain'));
            return;
          }
          const converted =
            mustConvert || (nextPath !== input.path && nextSize > 0 && nextSize < originalSize);
          resolve({
            path: nextPath,
            sizeBytes: nextSize || originalSize,
            originalSizeBytes: originalSize,
            compressed: converted,
            mimeType: 'image/jpeg',
            nameHint: preferJpegName(input.nameHint || input.path),
            reason: mustConvert ? 'image-format-converted' : undefined,
          });
        } catch {
          resolve(passthrough(input, 'image-size-read-failed'));
        }
      },
      fail: () => resolve(passthrough(input, 'image-compress-failed')),
    });
  });
}

function preferJpegName(nameOrPath: string): string {
  const base = nameOrPath.split(/[/\\]/).pop() || `image-${Date.now()}.jpg`;
  if (/\.(jpe?g)$/i.test(base)) return base;
  if (/\.(png|webp|gif|bmp|heic|heif|tiff?)$/i.test(base)) {
    return base.replace(/\.[^.]+$/i, '.jpg');
  }
  return /\./.test(base) ? base.replace(/\.[^.]+$/i, '.jpg') : `${base}.jpg`;
}

function compressVideoFile(input: CompressInput, scene: CompressScene): Promise<CompressResult> {
  const originalSize = Math.max(0, input.sizeBytes || 0);
  const profile = resolveVideoProfile(scene);
  if (originalSize > 0 && originalSize < profile.skipBelowBytes) {
    return Promise.resolve(passthrough(input, 'video-small-skip'));
  }
  if (typeof wx.compressVideo !== 'function') {
    return Promise.resolve(passthrough(input, 'compressVideo-unsupported'));
  }
  return new Promise((resolve) => {
    wx.compressVideo({
      src: input.path,
      quality: profile.quality,
      bitrate: profile.bitrate,
      fps: profile.fps,
      resolution: profile.resolution,
      success: async (result) => {
        try {
          const nextPath = result.tempFilePath || input.path;
          // 基础库文档：compressVideo.size 多为 KB
          const sizeKb = Number(result.size);
          let nextSize = Number.isFinite(sizeKb) && sizeKb > 0 ? Math.round(sizeKb * 1024) : 0;
          if (!nextSize) nextSize = await getLocalFileSize(nextPath).catch(() => originalSize);
          if (nextSize > 0 && originalSize > 0 && nextSize >= originalSize) {
            resolve(passthrough(input, 'video-no-gain'));
            return;
          }
          resolve({
            path: nextPath,
            sizeBytes: nextSize || originalSize,
            originalSizeBytes: originalSize,
            compressed: nextPath !== input.path && nextSize > 0 && nextSize < originalSize,
            mimeType: input.mimeType || 'video/mp4',
            nameHint: input.nameHint,
          });
        } catch {
          resolve(passthrough(input, 'video-size-read-failed'));
        }
      },
      fail: () => resolve(passthrough(input, 'video-compress-failed')),
    });
  });
}

/**
 * 上传前统一压缩入口。
 * - 图片：wx.compressImage（按场景质量）
 * - 视频：wx.compressVideo
 * - 音频 / 文档 / 压缩包：小程序无通用再压 API，透传（录音端已控码率）
 * 失败一律回退原文件，不阻断上传。
 */
export async function compressForUpload(input: CompressInput): Promise<CompressResult> {
  const path = (input.path || '').trim();
  if (!path) return passthrough(input, 'empty-path');

  let sizeBytes = Math.max(0, input.sizeBytes || 0);
  if (sizeBytes <= 0) {
    sizeBytes = await getLocalFileSize(path).catch(() => 0);
  }
  const normalized: CompressInput = { ...input, path, sizeBytes };
  const category = inferCompressCategory(normalized);
  const scene = input.scene || 'default';

  if (!category) {
    if (shouldPassThroughFile(input.nameHint || path)) {
      return passthrough(normalized, 'unknown-passthrough');
    }
    // 无扩展名时按图片尝试一次（chooseAvatar 常无后缀）
    if (scene === 'avatar' || scene === 'cover' || scene === 'feed' || scene === 'feedback') {
      return compressImageFile(normalized, scene);
    }
    return passthrough(normalized, 'unknown-category');
  }

  if (category === 'IMAGE') {
    let imageInput = normalized;
    // 无后缀或后缀不可信时，读文件头补全 MIME，确保 HEIC 等会走格式转换
    if (needsImageFormatConversion(normalized.nameHint, normalized.mimeType)) {
      const sniffed = await sniffImageFile(path).catch(() => null);
      if (sniffed) {
        imageInput = {
          ...normalized,
          mimeType: sniffed,
          nameHint: ensureImageNameHint(normalized.nameHint || path, sniffed),
        };
      }
    }
    return compressImageFile(imageInput, scene);
  }
  if (category === 'VIDEO') {
    return compressVideoFile(normalized, scene === 'feed' || scene === 'overview' ? scene : 'default');
  }
  // AUDIO / DOCUMENT / ARCHIVE：透传
  return passthrough(normalized, `${category.toLowerCase()}-passthrough`);
}

function ensureImageNameHint(nameOrPath: string, mime: string): string {
  const base = nameOrPath.split(/[/\\]/).pop() || `image-${Date.now()}`;
  if (extensionOf(base)) return base;
  if (/png/i.test(mime)) return `${base}.png`;
  if (/webp/i.test(mime)) return `${base}.webp`;
  if (/gif/i.test(mime)) return `${base}.gif`;
  if (/bmp/i.test(mime)) return `${base}.bmp`;
  if (/heic|heif/i.test(mime)) return `${base}.heic`;
  return `${base}.jpg`;
}

/** 批量压缩；单项失败不影响其它项。 */
export async function compressManyForUpload(
  items: CompressInput[],
): Promise<CompressResult[]> {
  const out: CompressResult[] = [];
  for (const item of items) {
    out.push(await compressForUpload(item));
  }
  return out;
}
