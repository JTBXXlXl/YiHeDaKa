import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import {
  copyFile,
  link,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { ConfigService } from '@nestjs/config';
import COS from 'cos-nodejs-sdk-v5';
import { getCredential, getPolicy } from 'qcloud-cos-sts';
import { OssStorage } from './oss.storage';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export interface StoredObject {
  sizeBytes: number;
  mimeType: string;
  etag?: string;
}
export interface UploadGrant {
  mode: 'local' | 'cos' | 'oss';
  bucket: string;
  region: string;
  objectKey: string;
  expiresAt: Date;
  credentials?: { tmpSecretId: string; tmpSecretKey: string; sessionToken: string };
  uploadUrl?: string;
}

const unavailable = () =>
  new AppException(
    ErrorCode.SERVICE_UNAVAILABLE,
    '存储服务暂不可用',
    HttpStatus.SERVICE_UNAVAILABLE,
  );

async function withinTimeout<T>(operation: Promise<T>, timeoutMs = 8_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(unavailable()), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class StorageGateway {
  private readonly localRoot: string;
  private readonly localGrants = new Map<
    string,
    { fileId: string; objectKey: string; mode: 'PREVIEW' | 'DOWNLOAD'; expiresAt: number }
  >();
  private readonly cos?: COS;
  private readonly oss?: OssStorage;
  private privateBucketChecked = false;

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {
    this.localRoot = resolve(
      process.cwd(),
      this.config.get('LOCAL_STORAGE_ROOT', { infer: true }) || 'storage',
    );
    const relativeRoot = relative(process.cwd(), this.localRoot);
    if (relativeRoot.startsWith('..') || relativeRoot === '' || relativeRoot.includes(`..${sep}`))
      throw new Error('本地存储目录必须位于项目根目录内');
    if (this.config.get('COS_MODE', { infer: true }) === 'oss') this.oss = new OssStorage(config);
    if (this.config.get('COS_MODE', { infer: true }) === 'cos') {
      this.cos = new COS({
        SecretId: config.get('COS_SECRET_ID', { infer: true }),
        SecretKey: config.get('COS_SECRET_KEY', { infer: true }),
        Timeout: 8_000,
      });
    }
  }

  bucket(): string {
    if (this.oss) return this.oss.bucket;
    return this.config.get('COS_MODE', { infer: true }) === 'local'
      ? 'local-private'
      : this.config.get('COS_BUCKET', { infer: true });
  }
  isLocal(): boolean {
    return !this.cos && !this.oss;
  }

  private localPath(objectKey: string): string {
    if (
      !/^sealed\/[0-9a-f-]{36}\/uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(
        objectKey,
      ) &&
      !/^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(objectKey) &&
      !/^covers\/[0-9a-f-]{36}\.png$/.test(objectKey) &&
      !/^book-covers\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(objectKey) &&
      !/^exports\/[0-9a-f-]{36}\.xlsx$/.test(objectKey) &&
      !/^exports\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.xlsx$/.test(objectKey) &&
      !/^book-previews\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[a-f0-9]{8,64}\/page-\d{1,3}\.png$/.test(
        objectKey,
      )
    )
      throw unavailable();
    const path = resolve(this.localRoot, ...objectKey.split('/'));
    const relativePath = relative(this.localRoot, path);
    if (
      !relativePath.startsWith(`sealed${sep}`) &&
      !relativePath.startsWith(`uploads${sep}`) &&
      !relativePath.startsWith(`covers${sep}`) &&
      !relativePath.startsWith(`book-covers${sep}`) &&
      !relativePath.startsWith(`exports${sep}`) &&
      !relativePath.startsWith(`book-previews${sep}`)
    )
      throw unavailable();
    return path;
  }

  private async localMetadata(objectKey: string): Promise<StoredObject | null> {
    const path = this.localPath(objectKey);
    try {
      const metadata = JSON.parse(await readFile(`${path}.meta.json`, 'utf8')) as StoredObject;
      const info = await stat(path);
      if (!info.isFile() || info.size !== metadata.sizeBytes) throw unavailable();
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
      if (hash.digest('hex') !== metadata.etag) throw unavailable();
      return metadata;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw unavailable();
    }
  }

  async issue(
    objectKey: string,
    sessionId: string,
    sessionExpiresAt: Date,
    video = false,
  ): Promise<UploadGrant> {
    if (!/^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(objectKey))
      throw unavailable();
    if (this.oss) return this.oss.issue(objectKey, sessionId, sessionExpiresAt, video);
    if (!this.cos)
      return {
        mode: 'local',
        bucket: this.bucket(),
        region: 'local',
        objectKey,
        expiresAt: sessionExpiresAt,
        uploadUrl: `/api/v1/uploads/local/${sessionId}`,
      };
    const region = this.config.get('COS_REGION', { infer: true });
    const bucket = this.bucket();
    try {
      if (!this.privateBucketChecked) {
        const acl = await withinTimeout(this.cos.getBucketAcl({ Bucket: bucket, Region: region }));
        if (
          acl.ACL !== 'private' ||
          acl.Grants?.some(
            (grant) =>
              'URI' in grant.Grantee && /\/(AllUsers|AuthenticatedUsers)$/.test(grant.Grantee.URI),
          )
        )
          throw unavailable();
        this.privateBucketChecked = true;
      }
      const credential = await withinTimeout(
        getCredential({
          secretId: this.config.get('COS_SECRET_ID', { infer: true }),
          secretKey: this.config.get('COS_SECRET_KEY', { infer: true }),
          region,
          durationSeconds: Math.min(
            600,
            Math.max(30, Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000)),
          ),
          policy: getPolicy(
            (video
              ? [
                  'name/cos:InitiateMultipartUpload',
                  'name/cos:UploadPart',
                  'name/cos:CompleteMultipartUpload',
                  'name/cos:AbortMultipartUpload',
                ]
              : ['name/cos:PutObject']
            ).map((action) => ({ action, bucket, region, prefix: objectKey })),
          ),
        }),
      );
      return {
        mode: 'cos',
        bucket,
        region,
        objectKey,
        expiresAt: new Date(credential.expiredTime * 1000),
        credentials: credential.credentials,
      };
    } catch {
      throw unavailable();
    }
  }

  /** Copy to a new server-only key before validating or publishing any uploaded bytes. */
  async seal(
    sourceKey: string,
    expected: StoredObject,
  ): Promise<StoredObject & { objectKey: string }> {
    if (
      !/^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(sourceKey) ||
      !expected.etag
    )
      throw unavailable();
    const objectKey = `sealed/${randomUUID()}/${sourceKey}`;
    if (this.oss) return this.oss.seal(sourceKey, expected);
    if (!this.cos) {
      const path = this.localPath(objectKey);
      await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
      await copyFile(this.localPath(sourceKey), path);
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
      const size = (await stat(path)).size;
      if (hash.digest('hex') !== expected.etag || size !== expected.sizeBytes) {
        await unlink(path).catch(() => undefined);
        throw unavailable();
      }
      await writeFile(`${path}.meta.json`, JSON.stringify(expected), { flag: 'wx', mode: 0o600 });
    } else {
      try {
        await withinTimeout(
          this.cos.putObjectCopy({
            Bucket: this.bucket(),
            Region: this.config.get('COS_REGION', { infer: true }),
            Key: objectKey,
            CopySource: `${this.bucket()}.cos.${this.config.get('COS_REGION', { infer: true })}.myqcloud.com/${sourceKey}`,
            CopySourceIfMatch: `"${expected.etag}"`,
            ACL: 'private',
            MetadataDirective: 'Replaced',
            ContentType: expected.mimeType,
          }),
        );
      } catch {
        throw unavailable();
      }
    }
    const sealed = await this.head(objectKey);
    if (
      !sealed ||
      sealed.sizeBytes !== expected.sizeBytes ||
      sealed.mimeType.toLowerCase() !== expected.mimeType.toLowerCase() ||
      !sealed.etag
    )
      throw unavailable();
    return { ...sealed, objectKey };
  }

  /** Receive bounded bytes directly to a temporary file, never retaining the whole upload in RAM. */
  async putLocalStream(
    objectKey: string,
    source: Readable,
    expectedSize: number,
    mimeType: string,
    partNumber?: number,
  ): Promise<void> {
    if (!this.isLocal() || expectedSize < 1 || expectedSize > 100 * 1024 * 1024)
      throw unavailable();
    const base = this.localPath(objectKey);
    if (
      partNumber !== undefined &&
      (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 20)
    )
      throw unavailable();
    const path =
      partNumber === undefined
        ? base
        : resolve(`${base}.parts`, String(partNumber).padStart(3, '0'));
    await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;
    const output = await open(temporary, 'wx', 0o600);
    const hash = createHash('sha256');
    let size = 0;
    const timer = setTimeout(() => source.destroy(new Error('UPLOAD_TIMEOUT')), 45_000);
    try {
      for await (const chunk of source) {
        const bytes = Buffer.from(chunk as Buffer);
        size += bytes.length;
        if (size > expectedSize)
          throw new AppException(ErrorCode.PAYLOAD_TOO_LARGE, '上传超过声明大小', 413);
        hash.update(bytes);
        let written = 0;
        while (written < bytes.length) {
          const result = await output.write(bytes, written, bytes.length - written);
          if (result.bytesWritten < 1) throw unavailable();
          written += result.bytesWritten;
        }
      }
      if (size !== expectedSize)
        throw new AppException(ErrorCode.VALIDATION_FAILED, '上传大小与声明不符', 400);
      const etag = hash.digest('hex');
      await output.close();
      if (partNumber !== undefined) {
        // Completed part retries may repeat identical bytes, but cannot replace a different part.
        const previous = await readFile(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (previous && createHash('sha256').update(previous).digest('hex') !== etag)
          throw new AppException(
            ErrorCode.CONFLICT,
            '分片内容与已有分片不一致',
            HttpStatus.CONFLICT,
          );
      }
      await rename(temporary, path);
      if (partNumber === undefined)
        await writeFile(`${path}.meta.json`, JSON.stringify({ sizeBytes: size, mimeType, etag }), {
          mode: 0o600,
        });
    } finally {
      clearTimeout(timer);
      await output.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
    }
  }

  /** Publish a lease-scoped object after the caller rechecks the session. */
  async promoteLocalStream(
    temporaryKey: string,
    objectKey: string,
    partNumber?: number,
  ): Promise<void> {
    if (!this.isLocal()) throw unavailable();
    const sourceBase = this.localPath(temporaryKey);
    const destinationBase = this.localPath(objectKey);
    const part = partNumber === undefined ? '' : `.parts/${String(partNumber).padStart(3, '0')}`;
    const source = `${sourceBase}${part}`;
    const destination = `${destinationBase}${part}`;
    await mkdir(resolve(destination, '..'), { recursive: true, mode: 0o700 });
    if (partNumber === undefined) {
      const metadata = await readFile(`${sourceBase}.meta.json`);
      await rename(source, destination);
      await writeFile(`${destinationBase}.meta.json`, metadata, { mode: 0o600 });
      return;
    }
    try {
      await link(source, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw unavailable();
      const digest = async (path: string) => {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
        return hash.digest('hex');
      };
      if ((await digest(source)) !== (await digest(destination)))
        throw new AppException(ErrorCode.CONFLICT, '分片内容与已有文件不一致', HttpStatus.CONFLICT);
    }
  }

  async head(objectKey: string): Promise<StoredObject | null> {
    if (this.oss) return this.oss.head(objectKey);
    if (!this.cos) return this.localMetadata(objectKey);
    try {
      const response = await withinTimeout(
        this.cos.headObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
        }),
      );
      const headers = response.headers ?? {};
      const sizeBytes = Number(headers['content-length']);
      if (!Number.isSafeInteger(sizeBytes)) throw unavailable();
      return {
        sizeBytes,
        mimeType: String(headers['content-type'] ?? ''),
        etag: String(headers.etag ?? '').replaceAll('"', ''),
      };
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'statusCode' in error &&
        error.statusCode === 404
      )
        return null;
      throw unavailable();
    }
  }

  async prefix(objectKey: string, etag?: string): Promise<Buffer> {
    if (this.oss) return this.oss.read(objectKey, 'bytes=0-15', etag);
    if (!this.cos) {
      const metadata = await this.localMetadata(objectKey);
      if (!metadata || (etag && metadata.etag !== etag)) throw unavailable();
      const handle = await open(this.localPath(objectKey), 'r');
      try {
        const bytes = Buffer.alloc(16);
        const { bytesRead } = await handle.read(bytes, 0, 16, 0);
        return bytes.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    }
    try {
      const response = await withinTimeout(
        this.cos.getObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          Range: 'bytes=0-15',
          IfMatch: etag ? `"${etag}"` : undefined,
        }),
      );
      return response.Body;
    } catch {
      throw unavailable();
    }
  }

  async range(objectKey: string, offset: number, length: number): Promise<Buffer> {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > 8 * 1024 * 1024
    )
      throw unavailable();
    if (this.oss) return this.oss.read(objectKey, `bytes=${offset}-${offset + length - 1}`);
    if (!this.cos) {
      const handle = await open(this.localPath(objectKey), 'r');
      try {
        const bytes = Buffer.alloc(length);
        const { bytesRead } = await handle.read(bytes, 0, length, offset);
        return bytes.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    }
    try {
      const result = await withinTimeout(
        this.cos.getObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          Range: `bytes=${offset}-${offset + length - 1}`,
        }),
      );
      return result.Body;
    } catch {
      throw unavailable();
    }
  }

  async putLocalPart(objectKey: string, partNumber: number, bytes: Buffer): Promise<void> {
    if (
      !this.isLocal() ||
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      partNumber > 20 ||
      bytes.length < 1 ||
      bytes.length > 5 * 1024 * 1024
    )
      throw unavailable();
    const directory = `${this.localPath(objectKey)}.parts`;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = resolve(directory, String(partNumber).padStart(3, '0'));
    try {
      const existing = await readFile(path);
      if (!existing.equals(bytes)) throw unavailable();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    try {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = await readFile(path);
      if (!existing.equals(bytes)) throw unavailable();
    }
  }

  async assembleLocalParts(
    objectKey: string,
    expectedSize: number,
    mimeType: string,
  ): Promise<void> {
    if (!this.isLocal()) throw unavailable();
    const path = this.localPath(objectKey);
    const count = Math.ceil(expectedSize / (5 * 1024 * 1024));
    if (count < 1 || count > 20) throw unavailable();
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    const hash = createHash('sha256');
    let total = 0;
    const output = await open(temporaryPath, 'wx', 0o600);
    try {
      for (let number = 1; number <= count; number++) {
        const partPath = resolve(`${path}.parts`, String(number).padStart(3, '0'));
        const info = await stat(partPath);
        const expected =
          number < count ? 5 * 1024 * 1024 : expectedSize - (count - 1) * 5 * 1024 * 1024;
        if (info.size !== expected) throw unavailable();
        for await (const chunk of createReadStream(partPath)) {
          const bytes = chunk as Buffer;
          hash.update(bytes);
          total += bytes.length;
          let written = 0;
          while (written < bytes.length) {
            const result = await output.write(bytes, written, bytes.length - written);
            if (result.bytesWritten < 1) throw unavailable();
            written += result.bytesWritten;
          }
        }
      }
      if (total !== expectedSize) throw unavailable();
      await output.close();
      await rename(temporaryPath, path);
      await writeFile(
        `${path}.meta.json`,
        JSON.stringify({ sizeBytes: total, mimeType, etag: hash.digest('hex') }),
        { mode: 0o600 },
      );
    } catch (error) {
      await output.close().catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
  }

  async putLocal(objectKey: string, object: StoredObject & { bytes: Buffer }): Promise<void> {
    if (!this.isLocal()) throw unavailable();
    const path = this.localPath(objectKey);
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    const metadataPath = `${path}.meta.json`;
    const temporaryMetadataPath = `${metadataPath}.${randomUUID()}.tmp`;
    await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
    try {
      const etag = createHash('sha256').update(object.bytes).digest('hex');
      await writeFile(temporaryPath, object.bytes, { flag: 'wx', mode: 0o600 });
      await writeFile(
        temporaryMetadataPath,
        JSON.stringify({ sizeBytes: object.sizeBytes, mimeType: object.mimeType, etag }),
        { flag: 'wx', mode: 0o600 },
      );
      await rename(temporaryPath, path);
      await rename(temporaryMetadataPath, metadataPath);
    } catch {
      throw unavailable();
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
      await unlink(temporaryMetadataPath).catch(() => undefined);
    }
  }

  accessUrl(
    objectKey: string,
    fileId: string,
    mode: 'PREVIEW' | 'DOWNLOAD',
    mimeType: string,
    maxExpiresAt?: Date,
  ) {
    const expiresAt = new Date(Math.min(Date.now() + 60_000, maxExpiresAt?.getTime() ?? Infinity));
    if (expiresAt <= new Date()) throw unavailable();
    if (this.oss) return this.oss.accessUrl(objectKey, mode, expiresAt);
    if (!this.cos) {
      for (const [existingToken, grant] of this.localGrants)
        if (grant.expiresAt <= Date.now()) this.localGrants.delete(existingToken);
      const token = randomBytes(32).toString('base64url');
      this.localGrants.set(token, { fileId, objectKey, mode, expiresAt: expiresAt.getTime() });
      const path = objectKey.startsWith('exports/') ? 'export-jobs/local' : 'files/local';
      return { url: `/api/v1/${path}/${fileId}?token=${token}`, expiresAt };
    }
    try {
      const disposition = mode === 'DOWNLOAD' ? 'attachment' : 'inline';
      const url = this.cos.getObjectUrl({
        Bucket: this.bucket(),
        Region: this.config.get('COS_REGION', { infer: true }),
        Key: objectKey,
        Sign: true,
        Method: 'GET',
        Expires: Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
        Protocol: 'https:',
        Query: {
          'response-content-disposition': disposition,
          'response-content-type': mimeType,
        },
      });
      if (!url.startsWith('https://')) throw unavailable();
      return { url, expiresAt };
    } catch {
      throw unavailable();
    }
  }

  /** Server-only URL for WeChat's asynchronous media fetch. Never return it to the client. */
  safetyReviewUrl(objectKey: string, mimeType: string): string {
    if (this.isLocal()) throw unavailable();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    if (this.oss) return this.oss.accessUrl(objectKey, 'PREVIEW', expiresAt).url;
    if (!this.cos) throw unavailable();
    const url = this.cos.getObjectUrl({
      Bucket: this.bucket(),
      Region: this.config.get('COS_REGION', { infer: true }),
      Key: objectKey,
      Sign: true,
      Method: 'GET',
      Expires: 600,
      Protocol: 'https:',
      Query: { 'response-content-type': mimeType },
    });
    if (!url.startsWith('https://')) throw unavailable();
    return url;
  }

  async readLocal(fileId: string, token: string) {
    if (!this.isLocal()) throw unavailable();
    const grant = this.localGrants.get(token);
    if (!grant || grant.fileId !== fileId || grant.expiresAt <= Date.now()) return null;
    const metadata = await this.localMetadata(grant.objectKey);
    if (!metadata || grant.expiresAt <= Date.now()) return null;
    return {
      bytes: await readFile(this.localPath(grant.objectKey)),
      mimeType: metadata.mimeType,
      mode: grant.mode,
    };
  }

  async readLocalStream(fileId: string, token: string) {
    if (!this.isLocal()) throw unavailable();
    const grant = this.localGrants.get(token);
    if (
      !grant ||
      grant.fileId !== fileId ||
      grant.expiresAt <= Date.now() ||
      !grant.objectKey.startsWith('exports/')
    )
      return null;
    const metadata = await this.localMetadata(grant.objectKey);
    if (!metadata || grant.expiresAt <= Date.now()) return null;
    return {
      stream: createReadStream(this.localPath(grant.objectKey)),
      mimeType: metadata.mimeType,
      size: metadata.sizeBytes,
    };
  }

  async delete(objectKey: string): Promise<void> {
    if (this.oss) return this.oss.delete(objectKey);
    if (!this.cos) {
      const path = this.localPath(objectKey);
      await unlink(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw unavailable();
      });
      await unlink(`${path}.meta.json`).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw unavailable();
      });
      await rm(`${path}.parts`, { recursive: true, force: true });
      return;
    }
    try {
      await withinTimeout(
        this.cos.deleteObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'statusCode' in error &&
        error.statusCode === 404
      )
        return;
      throw unavailable();
    }
  }

  async putExport(
    exportId: string,
    sourcePath: string,
    attemptId: string = randomUUID(),
  ): Promise<string> {
    if (!/^[0-9a-f-]{36}$/.test(exportId) || !/^[0-9a-f-]{36}$/.test(attemptId))
      throw unavailable();
    // Each execution owns its upload. A losing/failed execution must never
    // overwrite or compensate-delete the object published by another attempt.
    const objectKey = `exports/${exportId}/${attemptId}.xlsx`;
    const info = await stat(sourcePath);
    if (!info.isFile() || info.size < 1 || info.size > 500 * 1024 * 1024) throw unavailable();
    if (this.oss) {
      await this.oss.put(
        objectKey,
        sourcePath,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return objectKey;
    }
    if (!this.cos) {
      const path = this.localPath(objectKey);
      await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
      const temporary = `${path}.${randomUUID()}.tmp`;
      const metadataTemporary = `${path}.${randomUUID()}.meta.tmp`;
      try {
        await copyFile(sourcePath, temporary);
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(temporary)) hash.update(chunk as Buffer);
        await writeFile(
          metadataTemporary,
          JSON.stringify({
            sizeBytes: info.size,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            etag: hash.digest('hex'),
          }),
          { mode: 0o600 },
        );
        await rename(temporary, path);
        await rename(metadataTemporary, `${path}.meta.json`);
      } catch {
        await unlink(temporary).catch(() => undefined);
        await unlink(metadataTemporary).catch(() => undefined);
        await unlink(path).catch(() => undefined);
        await unlink(`${path}.meta.json`).catch(() => undefined);
        throw unavailable();
      }
      return objectKey;
    }
    try {
      await withinTimeout(
        this.cos.uploadFile({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          FilePath: sourcePath,
          SliceSize: 8 * 1024 * 1024,
          ChunkSize: 8 * 1024 * 1024,
          ContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ACL: 'private',
        }),
        10 * 60_000,
      );
      return objectKey;
    } catch {
      throw unavailable();
    }
  }

  async putCover(fileId: string, bytes: Buffer): Promise<string> {
    if (
      !/^[0-9a-f-]{36}$/.test(fileId) ||
      bytes.length < 50 ||
      bytes.length > 5 * 1024 * 1024 ||
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    )
      throw unavailable();
    const objectKey = `covers/${fileId}.png`;
    if (this.oss) {
      await this.oss.put(objectKey, bytes, 'image/png');
      return objectKey;
    }
    if (!this.cos) {
      await this.putLocal(objectKey, { sizeBytes: bytes.length, mimeType: 'image/png', bytes });
      return objectKey;
    }
    try {
      await withinTimeout(
        this.cos.putObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          Body: bytes,
          ContentType: 'image/png',
          ACL: 'private',
        }),
      );
      return objectKey;
    } catch {
      throw unavailable();
    }
  }

  async putBookCover(
    bookId: string,
    extension: 'png' | 'jpg' | 'webp',
    mimeType: string,
    bytes: Buffer,
  ): Promise<string> {
    const objectKey = `book-covers/${bookId}.${extension}`;
    if (this.oss) {
      await this.oss.put(objectKey, bytes, mimeType);
      return objectKey;
    }
    if (!this.cos) {
      await this.putLocal(objectKey, { sizeBytes: bytes.length, mimeType, bytes });
      return objectKey;
    }
    try {
      await withinTimeout(
        this.cos.putObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          Body: bytes,
          ContentType: mimeType,
          ACL: 'private',
        }),
      );
      return objectKey;
    } catch {
      throw unavailable();
    }
  }

  async readBookCover(objectKey: string): Promise<Buffer> {
    if (!/^book-covers\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(objectKey)) throw unavailable();
    if (this.oss) return this.oss.read(objectKey);
    if (!this.cos) return readFile(this.localPath(objectKey));
    try {
      const response = await withinTimeout(
        this.cos.getObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
        }),
      );
      return response.Body;
    } catch {
      throw unavailable();
    }
  }

  /** Read full object bytes for trusted internal keys (uploads / previews). */
  async readObject(objectKey: string): Promise<Buffer> {
    if (this.oss) return this.oss.read(objectKey);
    if (!this.cos) return readFile(this.localPath(objectKey));
    try {
      const response = await withinTimeout(
        this.cos.getObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
        }),
        60_000,
      );
      return response.Body;
    } catch {
      throw unavailable();
    }
  }

  async putBookPreviewPage(
    bookId: string,
    contentFileId: string,
    contentHash: string,
    page: number,
    bytes: Buffer,
  ): Promise<string> {
    if (
      !/^[0-9a-f-]{36}$/.test(bookId) ||
      !/^[0-9a-f-]{36}$/.test(contentFileId) ||
      !/^[a-f0-9]{8,64}$/.test(contentHash) ||
      !Number.isInteger(page) ||
      page < 1 ||
      page > 999 ||
      bytes.length < 50 ||
      bytes.length > 8 * 1024 * 1024
    )
      throw unavailable();
    const objectKey = `book-previews/${bookId}/${contentFileId}/${contentHash}/page-${page}.png`;
    if (this.oss) {
      await this.oss.put(objectKey, bytes, 'image/png');
      return objectKey;
    }
    if (!this.cos) {
      await this.putLocal(objectKey, { sizeBytes: bytes.length, mimeType: 'image/png', bytes });
      return objectKey;
    }
    try {
      await withinTimeout(
        this.cos.putObject({
          Bucket: this.bucket(),
          Region: this.config.get('COS_REGION', { infer: true }),
          Key: objectKey,
          Body: bytes,
          ContentType: 'image/png',
          ACL: 'private',
        }),
        60_000,
      );
      return objectKey;
    } catch {
      throw unavailable();
    }
  }
}
