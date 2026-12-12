import { AppError } from '../services/http';
import type { UploadGrant } from '../services/uploads';
import { hmacSha1Hex } from './sha1';

/** OSS V1 signing: only temporary credentials are accepted by callers. */
export function ossAuthorization(
  grant: UploadGrant, method: string, mimeType: string, date: string,
  query: Record<string, string> = {},
): { url: string; header: Record<string, string> } {
  if (grant.mode !== 'oss' || !grant.credentials || Date.parse(grant.expiresAt) <= Date.now() ||
      !Number.isFinite(Date.parse(grant.expiresAt)) ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(grant.bucket) ||
      !/^oss-cn-[a-z0-9-]+$/.test(grant.region) ||
      !/^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(grant.objectKey)) {
    throw new AppError('上传凭证无效或已过期', 'UPLOAD_GRANT_INVALID');
  }
  // OSS V1 的日期字段使用 x-oss-date 的值，与官方 SDK 保持一致。
  const header: Record<string, string> = {
    'content-type': mimeType,
    'x-oss-date': date,
    'x-oss-security-token': grant.credentials.sessionToken,
  };
  // Set a private object ACL on both PutObject and InitiateMultipartUpload.
  if ((method === 'PUT' && !query.uploadId) || 'uploads' in query) header['x-oss-object-acl'] = 'private';
  const queryKeys = Object.keys(query).sort();
  const resourceQuery = queryKeys.map((key) => key + (query[key] ? `=${query[key]}` : '')).join('&');
  const canonicalHeaders = Object.keys(header).filter((key) => key.startsWith('x-oss-')).sort()
    .map((key) => `${key}:${header[key].trim()}`).join('\n');
  const resource = `/${grant.bucket}/${grant.objectKey}${resourceQuery ? `?${resourceQuery}` : ''}`;
  const canonical = `${method}\n\n${mimeType}\n${date}\n${canonicalHeaders}\n${resource}`;
  const hex = hmacSha1Hex(grant.credentials.tmpSecretKey, canonical);
  const bytes = new Uint8Array(hex.match(/../g)!.map((value) => parseInt(value, 16)));
  header.Authorization = `OSS ${grant.credentials.tmpSecretId}:${wx.arrayBufferToBase64(bytes.buffer)}`;
  const wireQuery = queryKeys.map((key) => `${key}${query[key] ? `=${encodeURIComponent(query[key])}` : ''}`).join('&');
  return { url: `https://${grant.bucket}.${grant.region}.aliyuncs.com/${grant.objectKey}${wireQuery ? `?${wireQuery}` : ''}`, header };
}

export function createOssVideoPartUploader(input: {
  grant: UploadGrant; filePath: string; sizeBytes: number; mimeType: string;
  partSizeBytes: number; partCount: number;
  onProgress?: (progress: number, partNumber: number) => void;
}): { promise: Promise<void>; abort: () => void } {
  let aborted = false;
  let task: WechatMiniprogram.RequestTask | undefined;
  let uploadId = '';
  const call = (method: 'POST' | 'PUT' | 'DELETE', query: Record<string, string>, data: string | ArrayBuffer, mime: string, cleanup = false) =>
    new Promise<{ data: string; header: Record<string, unknown> }>((resolve, reject) => {
      if (aborted && !cleanup) return reject(new AppError('上传已取消', 'UPLOAD_CANCELED'));
      try {
        const signed = ossAuthorization(input.grant, method, mime, new Date().toUTCString(), query);
        const request = wx.request({ ...signed, method, data, dataType: 'text', timeout: 120000,
          success: (response) => {
            if (aborted && !cleanup) reject(new AppError('上传已取消', 'UPLOAD_CANCELED'));
            else if (response.statusCode >= 200 && response.statusCode < 300 && !/<Error>/.test(String(response.data))) resolve({ data: String(response.data), header: response.header });
            else reject(new AppError('视频分片上传失败，请重试', 'UPLOAD_PUT_FAILED'));
          },
          fail: () => reject(new AppError(aborted ? '上传已取消' : '视频上传网络异常，请重试', aborted ? 'UPLOAD_CANCELED' : 'UPLOAD_PUT_FAILED')),
        });
        if (!cleanup) task = request;
      } catch (error) { reject(error); }
    });
  const promise = (async () => {
    try {
      if (input.partSizeBytes !== 5 * 1024 * 1024 || input.partCount !== Math.ceil(input.sizeBytes / input.partSizeBytes) || input.partCount < 1 || input.partCount > 20) throw new AppError('视频分片参数无效', 'UPLOAD_GRANT_INVALID');
      const initiated = await call('POST', { uploads: '' }, '', input.mimeType);
      uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(initiated.data)?.[1] || '';
      if (!/^[A-Za-z0-9+/=_-]+$/.test(uploadId)) throw new AppError('视频上传会话无效', 'UPLOAD_GRANT_INVALID');
      const parts: string[] = [];
      for (let partNumber = 1; partNumber <= input.partCount; partNumber++) {
        if (aborted) throw new AppError('上传已取消', 'UPLOAD_CANCELED');
        const position = (partNumber - 1) * input.partSizeBytes;
        const data = await new Promise<ArrayBuffer>((resolve, reject) => wx.getFileSystemManager().readFile({
          filePath: input.filePath, position, length: Math.min(input.partSizeBytes, input.sizeBytes - position),
          success: (r) => resolve(r.data as ArrayBuffer), fail: () => reject(new AppError('读取视频分片失败', 'FILE_READ_FAILED')),
        }));
        const uploaded = await call('PUT', { uploadId, partNumber: String(partNumber) }, data, 'application/octet-stream');
        const etag = String(Object.entries(uploaded.header).find(([key]) => key.toLowerCase() === 'etag')?.[1] || '').replace(/"/g, '');
        if (!/^[A-Fa-f0-9-]+$/.test(etag)) throw new AppError('分片校验信息无效', 'UPLOAD_PUT_FAILED');
        parts.push(`<Part><PartNumber>${partNumber}</PartNumber><ETag>"${etag}"</ETag></Part>`);
        input.onProgress?.(Math.round(partNumber / input.partCount * 80) + 10, partNumber);
      }
      await call('POST', { uploadId }, `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`, 'application/xml');
    } catch (error) {
      if (uploadId) await call('DELETE', { uploadId }, '', 'application/octet-stream', true).catch(() => undefined);
      throw error;
    }
  })();
  return { promise, abort: () => { aborted = true; task?.abort(); } };
}
