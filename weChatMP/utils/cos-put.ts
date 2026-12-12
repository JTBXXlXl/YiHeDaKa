import { hmacSha1Hex, sha1Hex } from './sha1';
import { AppError } from '../services/http';
import type { UploadGrant } from '../services/uploads';
import { authStore } from '../stores/auth';
import { env } from '../config/env';
import { ossAuthorization } from './oss-put';

export interface BinaryPutTask {
  promise: Promise<void>;
  abort: () => void;
}

function camSafeUrlEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A');
}

function cosAuthorization(
  credentials: NonNullable<UploadGrant['credentials']>,
  method: string,
  pathname: string,
  headers: Record<string, string>,
  expiresAt: string,
): string {
  const now = Math.floor(Date.now() / 1000) - 1;
  const exp = Math.max(now + 30, Math.floor(Date.parse(expiresAt) / 1000) || now + 600);
  const keyTime = `${now};${exp}`;
  const signKey = hmacSha1Hex(credentials.tmpSecretKey, keyTime);
  const normalized: Record<string, string> = {};
  Object.keys(headers).forEach((key) => {
    normalized[key.toLowerCase()] = String(headers[key]).trim();
  });
  const headerList = Object.keys(normalized).sort();
  const httpHeaders = headerList
    .map((key) => `${camSafeUrlEncode(key)}=${camSafeUrlEncode(normalized[key])}`)
    .join('&');
  const httpString = `${method.toLowerCase()}\n${pathname}\n\n${httpHeaders}\n`;
  const stringToSign = `sha1\n${keyTime}\n${sha1Hex(httpString)}\n`;
  const signature = hmacSha1Hex(signKey, stringToSign);
  return [
    'q-sign-algorithm=sha1',
    `q-ak=${credentials.tmpSecretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${headerList.join(';')}`,
    'q-url-param-list=',
    `q-signature=${signature}`,
  ].join('&');
}

function readFileBuffer(filePath: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      success: (result) => resolve(result.data as ArrayBuffer),
      fail: (error) => reject(new AppError(error.errMsg || '读取本地文件失败', 'FILE_READ_FAILED')),
    });
  });
}

function putRequest(options: {
  url: string;
  header: Record<string, string>;
  data: ArrayBuffer;
  timeout?: number;
}): BinaryPutTask {
  let aborted = false;
  let task: WechatMiniprogram.RequestTask | null = null;
  const promise = new Promise<void>((resolve, reject) => {
    task = wx.request({
      url: options.url,
      method: 'PUT',
      header: options.header,
      data: options.data,
      timeout: options.timeout || 120000,
      success: (response) => {
        if (aborted) {
          reject(new AppError('上传已取消', 'UPLOAD_CANCELED'));
          return;
        }
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve();
          return;
        }
        reject(new AppError('对象上传失败，请重试', response.statusCode || 'UPLOAD_PUT_FAILED'));
      },
      fail: (error) => {
        if (aborted || /abort/i.test(error.errMsg || '')) {
          reject(new AppError('上传已取消', 'UPLOAD_CANCELED'));
          return;
        }
        reject(
          new AppError(
            error.errMsg.includes('timeout') ? '上传超时，请重试' : '上传网络异常，请重试',
            'UPLOAD_PUT_FAILED',
          ),
        );
      },
    });
  });
  return {
    promise,
    abort: () => {
      aborted = true;
      try {
        task?.abort();
      } catch {
        // ignore
      }
    },
  };
}

export async function putUploadObject(input: {
  grant: UploadGrant;
  filePath: string;
  mimeType: string;
}): Promise<BinaryPutTask> {
  if (input.grant.multipart) {
    throw new AppError('视频需走分片上传，请使用 multipart 流程', 'UPLOAD_REQUIRES_MULTIPART');
  }
  const data = await readFileBuffer(input.filePath);
  if (input.grant.mode === 'local') {
    if (!input.grant.uploadUrl) throw new AppError('本地上传地址无效', 'UPLOAD_GRANT_INVALID');
    const origin = env.apiBaseUrl.replace(/\/api\/v1$/, '');
    const token = authStore.getState().accessToken;
    return putRequest({
      url: `${origin}${input.grant.uploadUrl}`,
      header: {
        'content-type': input.mimeType,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      data,
    });
  }

  if (input.grant.mode === 'oss') {
    const signed = ossAuthorization(input.grant, 'PUT', input.mimeType, new Date().toUTCString());
    return putRequest({ ...signed, data });
  }
  if (!input.grant.credentials) throw new AppError('COS 临时凭证无效', 'UPLOAD_GRANT_INVALID');
  const host = `${input.grant.bucket}.cos.${input.grant.region}.myqcloud.com`;
  const pathname = `/${input.grant.objectKey}`;
  const headers: Record<string, string> = {
    host,
    'content-type': input.mimeType,
    'x-cos-security-token': input.grant.credentials.sessionToken,
  };
  const expiresAt =
    typeof input.grant.expiresAt === 'string'
      ? input.grant.expiresAt
      : new Date(input.grant.expiresAt).toISOString();
  const authorization = cosAuthorization(input.grant.credentials, 'PUT', pathname, headers, expiresAt);
  return putRequest({
    url: `https://${host}${pathname
      .split('/')
      .map((part) => (part ? encodeURIComponent(part) : ''))
      .join('/')}`,
    header: {
      Authorization: authorization,
      'Content-Type': input.mimeType,
      'x-cos-security-token': input.grant.credentials.sessionToken,
    },
    data,
  });
}

function readFileSlice(filePath: string, position: number, length: number): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      position,
      length,
      success: (result) => resolve(result.data as ArrayBuffer),
      fail: (error) => reject(new AppError(error.errMsg || '读取视频分片失败', 'FILE_READ_FAILED')),
    });
  });
}

/** Local-mode video multipart: PUT parts then caller assembles + completes. */
export function createLocalVideoPartUploader(input: {
  sessionId: string;
  filePath: string;
  sizeBytes: number;
  partSizeBytes: number;
  partCount: number;
  onProgress?: (progress: number, partNumber: number) => void;
}): { promise: Promise<void>; abort: () => void } {
  const tasks: BinaryPutTask[] = [];
  let aborted = false;
  const origin = env.apiBaseUrl.replace(/\/api\/v1$/, '');
  const token = authStore.getState().accessToken;

  const promise = (async () => {
    for (let partNumber = 1; partNumber <= input.partCount; partNumber += 1) {
      if (aborted) throw new AppError('上传已取消', 'UPLOAD_CANCELED');
      const position = (partNumber - 1) * input.partSizeBytes;
      const length = Math.min(input.partSizeBytes, input.sizeBytes - position);
      if (length <= 0) break;
      const data = await readFileSlice(input.filePath, position, length);
      if (aborted) throw new AppError('上传已取消', 'UPLOAD_CANCELED');
      const task = putRequest({
        url: `${origin}/api/v1/uploads/local/${encodeURIComponent(input.sessionId)}/parts/${partNumber}`,
        header: {
          'content-type': 'application/octet-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        data,
      });
      tasks.push(task);
      await task.promise;
      input.onProgress?.(Math.round((partNumber / input.partCount) * 80) + 10, partNumber);
    }
  })();

  return {
    promise,
    abort: () => {
      aborted = true;
      tasks.forEach((task) => task.abort());
    },
  };
}
