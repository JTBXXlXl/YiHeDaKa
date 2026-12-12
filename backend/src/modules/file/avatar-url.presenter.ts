import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { StorageGateway } from './storage.gateway';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCAL_FILE_RE =
  /\/files\/local\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\?|$)/i;

/**
 * 头像在库中应存 fileId（或可解析出 fileId 的旧签名 URL）。
 * 本地 PREVIEW token 仅约 60s 且在内存中，直接落库会导致重启/过期后全站头像失效。
 */
@Injectable()
export class AvatarUrlPresenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageGateway,
    private readonly config?: ConfigService<EnvironmentVariables, true>,
  ) {}

  extractFileId(raw: string | null | undefined): string | null {
    const value = (raw || '').trim();
    if (!value) return null;
    if (UUID_RE.test(value)) return value.toLowerCase();
    const match = LOCAL_FILE_RE.exec(value);
    return match?.[1]?.toLowerCase() ?? null;
  }

  async present(stored: string | null | undefined): Promise<string | null> {
    const values = await this.presentMany([stored]);
    return values[0] ?? null;
  }

  async presentMany(storedList: Array<string | null | undefined>): Promise<Array<string | null>> {
    const live = this.config?.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live';
    const parsed = storedList.map((raw) => {
      const value = (raw || '').trim();
      return { value, fileId: this.extractFileId(value) };
    });
    const ids = [
      ...new Set(parsed.map((item) => item.fileId).filter((id): id is string => Boolean(id))),
    ];
    const files = ids.length
      ? await this.prisma.file.findMany({
          where: {
            id: { in: ids },
            deletedAt: null,
            category: 'IMAGE',
            auditStatus: 'PASSED',
            status: { in: ['UPLOADED', 'BOUND'] },
          },
          select: {
            id: true,
            objectKey: true,
            mimeType: true,
            etag: true,
            wechatReview: { select: { state: true, objectKey: true, etag: true } },
          },
        })
      : [];
    const fileMap = new Map(files.map((file) => [file.id, file]));

    return parsed.map((item) => {
      if (!item.value) return null;
      if (!item.fileId) return null;
      const file = fileMap.get(item.fileId);
      if (!file) return null;
      if (
        live &&
        (file.wechatReview?.state !== 'PASSED' ||
          file.wechatReview.objectKey !== file.objectKey ||
          file.wechatReview.etag !== file.etag)
      )
        return null;
      try {
        return this.storage.accessUrl(file.objectKey, file.id, 'PREVIEW', file.mimeType).url;
      } catch {
        return null;
      }
    });
  }
}
