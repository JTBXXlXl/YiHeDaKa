import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { WechatMediaReviewService } from './wechat-media-review.service';

@Injectable()
export class FileReviewMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileReviewMonitor.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly db: PrismaService,
    private readonly mediaReview: WechatMediaReviewService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 60_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const backlog = await this.db.$queryRaw<Array<{ pending: bigint; oldestAgeSeconds: number }>>`
        SELECT count(*)::bigint AS pending,
          COALESCE(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP - min(f.uploaded_at)), 0)::integer AS "oldestAgeSeconds"
        FROM files f LEFT JOIN wechat_media_reviews r ON r.file_id=f.id
        WHERE f.audit_status='PENDING'::"FileAuditStatus" AND f.deleted_at IS NULL
          AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus")
          AND (r.file_id IS NULL OR r.state NOT IN ('TIMED_OUT', 'REVIEW', 'IGNORED'))
      `;
      const pending = Number(backlog[0]?.pending ?? 0n);
      const oldestAgeSeconds = backlog[0]?.oldestAgeSeconds ?? 0;
      const event = { event: 'file_review_backlog', pending, oldestAgeSeconds };
      if (oldestAgeSeconds >= 1800) this.logger.warn(event);
      else this.logger.log(event);
      if (this.config.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) === 'live') {
        const expired = await this.db.$queryRaw<Array<{ id: string }>>`
          SELECT f.id FROM files f LEFT JOIN wechat_media_reviews r ON r.file_id=f.id
          WHERE f.audit_status='PENDING'::"FileAuditStatus"
            AND f.deleted_at IS NULL AND f.uploaded_at <= CURRENT_TIMESTAMP - INTERVAL '60 minutes'
            AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus")
            AND f.category IN ('IMAGE'::"UploadCategory", 'AUDIO'::"UploadCategory")
            AND (r.file_id IS NULL OR r.state IN ('REQUESTING', 'FAILED', 'ACCEPTED', 'PENDING'))
          ORDER BY f.uploaded_at, f.id LIMIT 100
        `;
        for (const row of expired) await this.mediaReview.expire(row.id);
        await this.db.$executeRaw`
          INSERT INTO inbox_messages (id, user_id, kind, dedupe_key, target_id)
          SELECT gen_random_uuid(), f.owner_id, 'FILE_REVIEW_DELAYED',
            'FILE_REVIEW_DELAYED:' || f.id::text, f.id
          FROM files f JOIN users u ON u.id=f.owner_id
          WHERE f.audit_status='PENDING'::"FileAuditStatus" AND f.deleted_at IS NULL
            AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus")
            AND f.category IN ('IMAGE'::"UploadCategory", 'AUDIO'::"UploadCategory")
            AND f.size_bytes <= 10485760 AND u.status='ACTIVE'::"UserStatus"
            AND f.uploaded_at <= CURRENT_TIMESTAMP - INTERVAL '30 minutes'
            AND f.uploaded_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes'
          ORDER BY f.uploaded_at, f.id LIMIT 20 FOR UPDATE OF f SKIP LOCKED
          ON CONFLICT (dedupe_key) DO NOTHING
        `;
        const retry = await this.db.$queryRaw<Array<{ id: string }>>`
          SELECT f.id FROM files f LEFT JOIN wechat_media_reviews r ON r.file_id = f.id
          WHERE f.audit_status = 'PENDING'::"FileAuditStatus" AND f.deleted_at IS NULL
            AND f.status IN ('UPLOADED'::"FileStatus", 'BOUND'::"FileStatus")
            AND f.category IN ('IMAGE'::"UploadCategory", 'AUDIO'::"UploadCategory")
            AND f.size_bytes <= 10485760
            AND f.uploaded_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes'
            AND (r.file_id IS NULL OR (r.state IN ('FAILED', 'REQUESTING')
              AND r.attempted_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes'))
          ORDER BY f.uploaded_at ASC LIMIT 20
        `;
        for (const row of retry) await this.mediaReview.submit(row.id);
        const stalled = await this.db.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*)::bigint AS count FROM wechat_media_reviews
          WHERE state = 'ACCEPTED' AND accepted_at < CURRENT_TIMESTAMP - INTERVAL '30 minutes'
            AND accepted_at > CURRENT_TIMESTAMP - INTERVAL '60 minutes'
        `;
        if (Number(stalled[0]?.count ?? 0n) > 0)
          this.logger.warn({
            event: 'wechat_media_review_callback_stalled',
            count: Number(stalled[0].count),
          });
        const review = await this.db.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*)::bigint AS count FROM wechat_media_reviews r
          JOIN files f ON f.id = r.file_id
          WHERE r.state = 'REVIEW' AND f.audit_status = 'PENDING'::"FileAuditStatus"
            AND f.deleted_at IS NULL
        `;
        if (Number(review[0]?.count ?? 0n) > 0)
          this.logger.warn({
            event: 'wechat_media_review_pending_decision',
            count: Number(review[0].count),
          });
      }
    } catch {
      this.logger.error({ event: 'file_review_monitor_failed' });
    } finally {
      this.running = false;
    }
  }
}
