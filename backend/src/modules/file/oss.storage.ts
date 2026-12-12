import OSS from 'ali-oss';
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { StoredObject, UploadGrant } from './storage.gateway';

const unavailable = () => new AppException(ErrorCode.SERVICE_UNAVAILABLE, '存储服务暂不可用', 503);

/** Cloud operations only. Authorization remains in the existing file/upload services. */
export class OssStorage {
  private readonly logger = new Logger(OssStorage.name);
  readonly client: OSS;
  private readonly sts: OSS.STS;
  readonly bucket: string;
  readonly region: string;

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {
    this.bucket = config.get('OSS_BUCKET', { infer: true });
    this.region = config.get('OSS_REGION', { infer: true });
    const credentials = {
      accessKeyId: config.get('OSS_ACCESS_KEY_ID', { infer: true }),
      accessKeySecret: config.get('OSS_ACCESS_KEY_SECRET', { infer: true }),
    };
    this.client = new OSS({
      ...credentials,
      bucket: this.bucket,
      region: this.region,
      secure: true,
      timeout: 8_000,
    });
    this.sts = new OSS.STS(credentials);
  }

  private recordFailure(operation: string, error: unknown): void {
    // Do not log SDK messages, request headers, object keys or signed URLs.
    if (error instanceof AppException) return;
    const fields = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
    const knownCodes = new Set([
      'AccessDenied',
      'NoPermission',
      'Forbidden.RAM',
      'EntityNotExist.Role',
      'InvalidParameter.RoleArn',
      'InvalidParameter.Policy',
      'InvalidParameter.DurationSeconds',
      'InvalidAccessKeyId',
      'SignatureDoesNotMatch',
      'RequestTimeTooSkewed',
      'RequestTimeout',
      'ConnectionTimeoutError',
      'ResponseTimeoutError',
      'NetworkingError',
      'NoSuchBucket',
      'NoSuchKey',
      'PreconditionFailed',
      'RequestError',
      'ECONNREFUSED',
      'ECONNRESET',
      'ENOTFOUND',
      'EAI_AGAIN',
      'ETIMEDOUT',
    ]);
    const code = [fields.code, fields.name].find(
      (value) => typeof value === 'string' && knownCodes.has(value),
    );
    const status = fields.status ?? fields.statusCode;
    this.logger.warn({
      event: 'oss_operation_failed',
      operation,
      cloudCode: code ?? 'UNKNOWN',
      ...(typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
        ? { cloudStatus: status }
        : {}),
    });
  }

  private async run<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.recordFailure(name, error);
      throw unavailable();
    }
  }

  async assertPrivate(): Promise<void> {
    await this.run('GetBucketAcl', async () => {
      if ((await this.client.getBucketACL(this.bucket)).acl !== 'private') throw unavailable();
    });
  }

  async issue(
    objectKey: string,
    sessionId: string,
    expiresAt: Date,
    video: boolean,
  ): Promise<UploadGrant> {
    return this.run('AssumeRole', async () => {
      if (expiresAt.getTime() <= Date.now()) throw unavailable();
      await this.assertPrivate();
      // STS has a 900-second minimum. The OSS policy expires at the 10-minute session
      // boundary so canceled-batch accounting/cleanup does not outlive its protection.
      const resource = `acs:oss:*:*:${this.bucket}/${objectKey}`;
      const result = await this.sts.assumeRole(
        this.config.get('OSS_STS_ROLE_ARN', { infer: true }),
        {
          Version: '1',
          Statement: [
            {
              Effect: 'Allow',
              Action: video ? ['oss:PutObject', 'oss:AbortMultipartUpload'] : ['oss:PutObject'],
              Resource: [resource],
              Condition: {
                DateLessThan: { 'acs:CurrentTime': expiresAt.toISOString() },
                Bool: { 'acs:SecureTransport': 'true' },
              },
            },
            {
              Effect: 'Deny',
              Action: ['oss:PutObject'],
              Resource: [resource],
              Condition: {
                StringEquals: { 'oss:x-oss-object-acl': ['public-read', 'public-read-write'] },
              },
            },
          ],
        },
        900,
        `upload-${sessionId}`,
        { timeout: 8_000, ctx: undefined },
      );
      const c = result.credentials;
      if (
        !c.AccessKeyId ||
        !c.AccessKeySecret ||
        !c.SecurityToken ||
        !Number.isFinite(Date.parse(c.Expiration))
      )
        throw unavailable();
      return {
        mode: 'oss',
        bucket: this.bucket,
        region: this.region,
        objectKey,
        expiresAt: new Date(Math.min(expiresAt.getTime(), Date.parse(c.Expiration))),
        credentials: {
          tmpSecretId: c.AccessKeyId,
          tmpSecretKey: c.AccessKeySecret,
          sessionToken: c.SecurityToken,
        },
      };
    });
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.head(key);
      const h = result.res.headers as Record<string, string>;
      const sizeBytes = Number(h['content-length']);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) throw unavailable();
      return {
        sizeBytes,
        mimeType: String(h['content-type'] ?? ''),
        etag: String(h.etag ?? '').replaceAll('"', ''),
      };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'status' in error && error.status === 404)
        return null;
      this.recordFailure('HeadObject', error);
      throw unavailable();
    }
  }

  async seal(
    sourceKey: string,
    expected: StoredObject,
  ): Promise<StoredObject & { objectKey: string }> {
    return this.run('CopyObject', async () => {
      await this.assertPrivate();
      const objectKey = `sealed/${randomUUID()}/${sourceKey}`;
      await this.client.copy(objectKey, sourceKey, {
        headers: {
          'x-oss-copy-source-if-match': `"${expected.etag}"`,
          'x-oss-object-acl': 'private',
          'x-oss-metadata-directive': 'REPLACE',
          'Content-Type': expected.mimeType,
        },
      });
      const metadata = await this.head(objectKey);
      if (
        !metadata ||
        metadata.sizeBytes !== expected.sizeBytes ||
        metadata.mimeType.toLowerCase() !== expected.mimeType.toLowerCase() ||
        !metadata.etag
      )
        throw unavailable();
      return { ...metadata, objectKey };
    });
  }

  async read(key: string, range?: string, etag?: string): Promise<Buffer> {
    return this.run('GetObject', async () => {
      const result = await this.client.get(key, {
        timeout: range ? 8_000 : 60_000,
        headers: {
          ...(range ? { Range: range } : {}),
          ...(etag ? { 'If-Match': `"${etag}"` } : {}),
        },
      });
      return result.content as Buffer;
    });
  }

  async put(key: string, source: Buffer | string, mimeType: string): Promise<void> {
    await this.run('PutObject', async () => {
      await this.assertPrivate();
      await this.client.put(key, source, {
        mime: mimeType,
        timeout: typeof source === 'string' ? 10 * 60_000 : 8_000,
        headers: { 'x-oss-object-acl': 'private' },
      });
    });
  }

  async delete(key: string): Promise<void> {
    await this.run('DeleteObject', async () => {
      await this.client.delete(key);
    });
  }

  accessUrl(key: string, mode: 'PREVIEW' | 'DOWNLOAD', expiresAt: Date) {
    try {
      // OSS rejects response-content-type overrides (0017-00000902).
      // Keep the validated MIME stored on the object itself.
      // The SDK rounds its clock to seconds; keep the URL within our absolute deadline.
      const expires = Math.floor(expiresAt.getTime() / 1000) - Math.ceil(Date.now() / 1000);
      if (expires < 1) throw unavailable();
      const url = this.client.signatureUrl(key, {
        expires,
        method: 'GET',
        response: {
          'content-disposition': mode === 'DOWNLOAD' ? 'attachment' : 'inline',
        },
      });
      if (!url.startsWith('https://')) throw unavailable();
      return { url, expiresAt };
    } catch (error) {
      this.recordFailure('SignAccessUrl', error);
      throw unavailable();
    }
  }
}
