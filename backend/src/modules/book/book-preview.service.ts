import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fork, spawn, type ForkOptions } from 'node:child_process';
import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'node:fs';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { StorageGateway } from '../file/storage.gateway';

const MAX_PREVIEW_PAGES = 40;
const previewUnavailable = (message = '预览暂不可用') =>
  new AppException(ErrorCode.PREVIEW_UNAVAILABLE, message, HttpStatus.SERVICE_UNAVAILABLE);

function isPdfMime(mime: string, name: string): boolean {
  const m = mime.toLowerCase();
  const n = name.toLowerCase();
  return m.includes('pdf') || n.endsWith('.pdf');
}

function isOfficeMime(mime: string, name: string): boolean {
  const m = mime.toLowerCase();
  const n = name.toLowerCase();
  return (
    m.includes('msword') ||
    m.includes('wordprocessingml') ||
    n.endsWith('.doc') ||
    n.endsWith('.docx')
  );
}

function contentHashOf(file: {
  etag: string | null;
  sizeBytes: bigint | number;
  contentFileId: string;
}): string {
  if (file.etag && /^[a-f0-9]{8,64}$/i.test(file.etag)) return file.etag.toLowerCase().slice(0, 64);
  return createHash('sha256')
    .update(`${file.contentFileId}:${String(file.sizeBytes)}`)
    .digest('hex')
    .slice(0, 32);
}

@Injectable()
export class BookPreviewService {
  private previewRunning = false;
  private readonly logger = new Logger(BookPreviewService.name);

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() private readonly storage?: StorageGateway,
  ) {}

  private async renderPdfPages(pdfBytes: Buffer): Promise<{ pages: Buffer[]; truncated: boolean }> {
    const compiled = join(__dirname, 'pdf-preview.worker.js');
    const workerPath = existsSync(compiled) ? compiled : join(__dirname, 'pdf-preview.worker.ts');
    return new Promise((resolve, reject) => {
      const options: ForkOptions & { windowsHide: boolean } = {
        execArgv: existsSync(compiled)
          ? ['--max-old-space-size=192']
          : ['--max-old-space-size=192', '--require', 'ts-node/register/transpile-only'],
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        windowsHide: true,
      };
      const worker = fork(workerPath, [], options);
      worker.send(new Uint8Array(pdfBytes));
      const timer = setTimeout(() => {
        worker.kill('SIGKILL');
        reject(previewUnavailable('PDF 渲染超时'));
      }, 60_000);
      worker.once(
        'message',
        (message: { error?: string; pages?: Uint8Array[]; truncated?: boolean }) => {
          clearTimeout(timer);
          worker.kill('SIGKILL');
          if (message.error || !message.pages?.length) reject(previewUnavailable('PDF 渲染失败'));
          else
            resolve({
              pages: message.pages.map((page) => Buffer.from(page)),
              truncated: Boolean(message.truncated),
            });
        },
      );
      worker.once('error', () => {
        clearTimeout(timer);
        reject(previewUnavailable('PDF 渲染失败'));
      });
      worker.once('exit', (code) => {
        clearTimeout(timer);
        void code;
        reject(previewUnavailable('PDF 渲染失败'));
      });
    });
  }

  private async convertOfficeToPdf(bytes: Buffer, originalName: string): Promise<Buffer> {
    const bin = (this.config.get('LIBREOFFICE_BIN', { infer: true }) || '').trim();
    if (!bin) throw previewUnavailable('未配置文档转换服务');
    const workDir = await mkdtemp(join(tmpdir(), 'easyhe-preview-'));
    const safeName = basename(originalName || 'document.docx').replace(
      /[^\w.\u4e00-\u9fff-]+/g,
      '_',
    );
    const inputPath = join(workDir, safeName || 'document.docx');
    try {
      await writeFile(inputPath, bytes);
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          bin,
          [
            '--headless',
            '--nologo',
            '--nolockcheck',
            '--convert-to',
            'pdf',
            '--outdir',
            workDir,
            inputPath,
          ],
          { windowsHide: true },
        );

        child.stderr.on('data', (chunk: Buffer) => {
          void chunk; // Drain stderr without retaining document content or internal paths.
        });
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(previewUnavailable('文档转换超时'));
        }, 90_000);
        child.on('error', (error) => {
          clearTimeout(timer);
          void error;
          reject(previewUnavailable('文档转换不可用'));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(previewUnavailable('文档转换失败'));
        });
      });
      const pdfName = `${safeName.replace(/\.[^.]+$/, '')}.pdf`;
      return await readFile(join(workDir, pdfName));
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw previewUnavailable('文档转换失败');
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async ensurePreviewPages(input: {
    bookId: string;
    contentFileId: string;
    objectKey: string;
    mimeType: string;
    originalName: string;
    etag: string | null;
    sizeBytes: bigint | number;
  }): Promise<{
    objectKeys: string[];
    pageCount: number;
    truncated: boolean;
    contentHash: string;
  }> {
    if (!this.storage) throw previewUnavailable('存储服务暂不可用');
    const mime = input.mimeType || '';
    const name = input.originalName || '';
    const pdfLike = isPdfMime(mime, name);
    const officeLike = isOfficeMime(mime, name);
    if (!pdfLike && !officeLike) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        '仅支持 PDF/DOC/DOCX 预览',
        HttpStatus.BAD_REQUEST,
      );
    }

    const contentHash = contentHashOf(input);
    const cached: string[] = [];
    for (let page = 1; page <= MAX_PREVIEW_PAGES; page += 1) {
      const objectKey = `book-previews/${input.bookId}/${input.contentFileId}/${contentHash}/page-${page}.png`;
      const head = await this.storage.head(objectKey).catch(() => null);
      if (!head) break;
      cached.push(objectKey);
    }
    if (cached.length > 0) {
      return {
        objectKeys: cached,
        pageCount: cached.length,
        truncated: cached.length >= MAX_PREVIEW_PAGES,
        contentHash,
      };
    }

    if (this.previewRunning) throw previewUnavailable('预览服务繁忙，请稍后重试');
    if (BigInt(input.sizeBytes) > 50n * 1024n * 1024n)
      throw previewUnavailable('源文件超过预览限制');
    this.previewRunning = true;
    try {
      const sourceBytes = await this.storage.readObject(input.objectKey);
      let pdfBytes = sourceBytes;
      if (officeLike) pdfBytes = await this.convertOfficeToPdf(sourceBytes, name);
      let rendered: { pages: Buffer[]; truncated: boolean };
      try {
        rendered = await this.renderPdfPages(pdfBytes);
      } catch (error) {
        this.logger.error({
          event: 'pdf_render_failed',
          errorType: error instanceof Error ? error.name : 'UnknownError',
        });
        throw previewUnavailable('PDF 渲染失败');
      }
      const objectKeys: string[] = [];
      for (let index = 0; index < rendered.pages.length; index += 1) {
        const page = index + 1;
        const objectKey = await this.storage.putBookPreviewPage(
          input.bookId,
          input.contentFileId,
          contentHash,
          page,
          rendered.pages[index],
        );
        objectKeys.push(objectKey);
      }
      return {
        objectKeys,
        pageCount: objectKeys.length,
        truncated: rendered.truncated,
        contentHash,
      };
    } finally {
      this.previewRunning = false;
    }
  }

  issuePageUrls(objectKeys: string[]): Array<{ page: number; url: string; expiresAt: Date }> {
    if (!this.storage) throw previewUnavailable('存储服务暂不可用');
    const storage = this.storage;
    return objectKeys.map((objectKey, index) => {
      const grantId = randomUUID();
      const access = storage.accessUrl(objectKey, grantId, 'PREVIEW', 'image/png');
      return { page: index + 1, url: access.url, expiresAt: access.expiresAt };
    });
  }
}
