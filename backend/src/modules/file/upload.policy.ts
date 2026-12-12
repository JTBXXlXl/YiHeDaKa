import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UploadCategory } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import type { CreateUploadSessionDto } from './upload.dto';

const mimeByExtension: Record<string, { category: UploadCategory; mimes: string[] }> = {
  mp4: { category: UploadCategory.VIDEO, mimes: ['video/mp4'] },
  mov: { category: UploadCategory.VIDEO, mimes: ['video/quicktime'] },
  m4a: { category: UploadCategory.AUDIO, mimes: ['audio/mp4'] },
  mp3: { category: UploadCategory.AUDIO, mimes: ['audio/mpeg'] },
  aac: { category: UploadCategory.AUDIO, mimes: ['audio/aac'] },
  // H5 / 部分安卓·鸿蒙浏览器 MediaRecorder；微信原生录音仍多为 m4a/aac
  webm: { category: UploadCategory.AUDIO, mimes: ['audio/webm'] },
  jpg: { category: UploadCategory.IMAGE, mimes: ['image/jpeg'] },
  jpeg: { category: UploadCategory.IMAGE, mimes: ['image/jpeg'] },
  png: { category: UploadCategory.IMAGE, mimes: ['image/png'] },
  webp: { category: UploadCategory.IMAGE, mimes: ['image/webp'] },
  pdf: { category: UploadCategory.DOCUMENT, mimes: ['application/pdf'] },
  doc: { category: UploadCategory.DOCUMENT, mimes: ['application/msword'] },
  docx: {
    category: UploadCategory.DOCUMENT,
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  },
  xls: { category: UploadCategory.DOCUMENT, mimes: ['application/vnd.ms-excel'] },
  xlsx: {
    category: UploadCategory.DOCUMENT,
    mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  },
  ppt: { category: UploadCategory.DOCUMENT, mimes: ['application/vnd.ms-powerpoint'] },
  pptx: {
    category: UploadCategory.DOCUMENT,
    mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  },
  txt: { category: UploadCategory.DOCUMENT, mimes: ['text/plain'] },
  zip: {
    category: UploadCategory.ARCHIVE,
    mimes: ['application/zip', 'application/x-zip-compressed'],
  },
};

const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

@Injectable()
export class UploadPolicy {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  /** Strip parameters (`audio/webm;codecs=opus` → `audio/webm`) for whitelist + storage match. */
  normalizeMime(mimeType: string): string {
    return mimeType.split(';', 1)[0].trim().toLowerCase();
  }

  validate(input: CreateUploadSessionDto): { extension: string; mimeType: string } {
    if (
      !input.originalName ||
      input.originalName.includes('/') ||
      input.originalName.includes('\\') ||
      [...input.originalName].some((char) => (char.codePointAt(0) ?? 0) < 32)
    )
      throw invalid('文件名无效');
    const extension = input.originalName.split('.').pop()?.toLowerCase() ?? '';
    const mimeType = this.normalizeMime(input.mimeType);
    const rule = mimeByExtension[extension];
    if (!rule || rule.category !== input.category || !rule.mimes.includes(mimeType))
      throw invalid('文件类型或 MIME 不支持');
    if (
      this.config.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live' &&
      (!['IMAGE', 'AUDIO'].includes(input.category) || input.sizeBytes > 10 * 1024 * 1024)
    )
      throw invalid('该文件暂不支持安全审核，无法上传');
    const limit =
      input.category === UploadCategory.IMAGE
        ? this.config.get('UPLOAD_MAX_IMAGE_MB', { infer: true })
        : input.category === UploadCategory.VIDEO
          ? this.config.get('UPLOAD_MAX_VIDEO_MB', { infer: true })
          : input.category === UploadCategory.AUDIO
            ? this.config.get('UPLOAD_MAX_AUDIO_MB', { infer: true })
            : this.config.get('UPLOAD_MAX_FILE_MB', { infer: true });
    if (
      !Number.isSafeInteger(input.sizeBytes) ||
      input.sizeBytes <= 0 ||
      input.sizeBytes > limit * 1024 * 1024
    )
      throw invalid(`文件大小无效或超过 ${limit} MiB 上限`);
    return { extension, mimeType };
  }

  maxCount(category: UploadCategory): number {
    if (category === UploadCategory.VIDEO) return 1;
    // AUDIO：单会话仍 1 文件；同 batch 硬顶 5，与 contentRule.audio.maxCount（1–5）对齐。
    if (category === UploadCategory.AUDIO) return 5;
    return this.config.get(
      category === UploadCategory.IMAGE ? 'UPLOAD_MAX_IMAGE_COUNT' : 'UPLOAD_MAX_FILE_COUNT',
      { infer: true },
    );
  }
  maxTotalBytes(): number {
    return this.config.get('UPLOAD_MAX_TOTAL_MB', { infer: true }) * 1024 * 1024;
  }
  maxVideoDurationMs(): number {
    return this.config.get('UPLOAD_MAX_VIDEO_DURATION_SEC', { infer: true }) * 1000;
  }
  maxAudioDurationMs(): number {
    return 600_000;
  }

  verifySignature(extension: string, bytes: Buffer): boolean {
    if (extension === 'mp4' || extension === 'mov' || extension === 'm4a')
      return bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
    if (extension === 'mp3')
      return (
        bytes.toString('ascii', 0, 3) === 'ID3' ||
        (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      );
    if (extension === 'aac')
      return bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
    if (extension === 'webm')
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
      );
    if (extension === 'jpg' || extension === 'jpeg')
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (extension === 'png')
      return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    if (extension === 'webp')
      return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (extension === 'pdf') return bytes.toString('ascii', 0, 5) === '%PDF-';
    if (['zip', 'docx', 'xlsx', 'pptx'].includes(extension))
      return ['504b0304', '504b0506', '504b0708'].includes(bytes.subarray(0, 4).toString('hex'));
    if (['doc', 'xls', 'ppt'].includes(extension))
      return bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
    if (extension === 'txt') {
      if (bytes.includes(0)) return false;
      try {
        // The 16-byte prefix may end in the middle of a UTF-8 character.
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }).length > 0;
      } catch {
        return false;
      }
    }
    return false;
  }
}
