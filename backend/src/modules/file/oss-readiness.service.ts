import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class OssReadinessService implements OnModuleInit {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly db: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('COS_MODE', { infer: true }) !== 'oss') return;
    const bucket = this.config.get('OSS_BUCKET', { infer: true });
    const [file, session, lease] = await Promise.all([
      this.db.file.findFirst({ where: { bucket: { not: bucket } }, select: { id: true } }),
      this.db.uploadSession.findFirst({ where: { bucket: { not: bucket } }, select: { id: true } }),
      this.db.uploadStreamLease.findFirst({ select: { id: true } }),
    ]);
    if (file || session || lease)
      throw new Error('OSS 切换前必须完成历史对象迁移和上传租约清理；不能只切换 COS_MODE');
  }
}
