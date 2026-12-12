import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type Activity } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { CompletionFactService } from '../statistics/completion-fact.service';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { taskBusinessDate } from './reminder.policy';
import { NotificationGateway } from './notification.gateway';
import { NudgeMode, type CreateNudgeDto } from './nudge.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '活动不存在', HttpStatus.NOT_FOUND);
const conflict = (message: string) =>
  new AppException(ErrorCode.CONFLICT, message, HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
type Candidate = {
  userId: string;
  nickname: string | null;
  avatarUrl: string | null;
  hasSubscription: boolean;
  canSend: boolean;
  reason: string | null;
  sentToday: number;
  nextAllowedAt: Date | null;
};
type BatchRow = {
  id: string;
  status: string;
  requested_count: number;
  eligible_count: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  created_at: Date;
  completed_at: Date | null;
};

@Injectable()
export class NudgeService {
  private readonly facts = new CompletionFactService();
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly gateway: NotificationGateway,
    private readonly avatars: AvatarUrlPresenter,
  ) {}

  private async activity(actorId: string, activityId: string): Promise<Activity> {
    const activity = await this.db.activity.findUnique({
      where: { id: activityId },
      include: { group: true },
    });
    if (!activity || activity.ownerId !== actorId || activity.type !== 'CHECKIN') throw hidden();
    return activity;
  }

  private async eligibleIds(
    tx: Prisma.TransactionClient,
    activity: Activity,
    actorId: string,
  ): Promise<string[]> {
    const rows =
      activity.groupId && activity.openToMembers
        ? await tx.$queryRaw<
            Array<{ user_id: string }>
          >`SELECT gm.user_id FROM group_members gm JOIN users u ON u.id=gm.user_id
          WHERE gm.group_id=${activity.groupId}::uuid AND gm.status='ACTIVE' AND u.status='ACTIVE' AND gm.user_id<>${actorId}::uuid ORDER BY gm.user_id`
        : activity.groupId
          ? await tx.$queryRaw<
              Array<{ user_id: string }>
            >`SELECT am.user_id FROM activity_members am JOIN group_members gm ON gm.group_id=${activity.groupId}::uuid AND gm.user_id=am.user_id
            JOIN users u ON u.id=am.user_id WHERE am.activity_id=${activity.id}::uuid AND am.status='ACTIVE' AND gm.status='ACTIVE' AND u.status='ACTIVE' AND am.user_id<>${actorId}::uuid ORDER BY am.user_id`
          : await tx.$queryRaw<
              Array<{ user_id: string }>
            >`SELECT am.user_id FROM activity_members am JOIN users u ON u.id=am.user_id
            WHERE am.activity_id=${activity.id}::uuid AND am.status='ACTIVE' AND u.status='ACTIVE' AND am.user_id<>${actorId}::uuid ORDER BY am.user_id`;
    return rows.map((row) => row.user_id);
  }

  private async status(
    tx: Prisma.TransactionClient,
    actorId: string,
    activity: Activity,
    userId: string,
    day: string,
    templateId: string,
    now: Date,
  ): Promise<Candidate | null> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { nickname: true, avatarUrl: true, status: true },
    });
    if (user?.status !== 'ACTIVE') return null;
    if (activity.groupId) {
      const gm = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId: activity.groupId, userId } },
      });
      if (gm?.status !== 'ACTIVE') return null;
    }
    if (!activity.groupId || !activity.openToMembers) {
      const am = await tx.activityMember.findUnique({
        where: { activityId_userId: { activityId: activity.id, userId } },
      });
      if (am?.status !== 'ACTIVE') return null;
    }
    const fact = await this.facts.task(tx, activity.id, userId, day);
    if (!fact?.required || fact.completed) return null;
    const [grant] = await tx.$queryRaw<
      Array<{ available: number }>
    >`SELECT available_count-reserved_count AS available
      FROM wechat_subscription_grants WHERE user_id=${userId}::uuid AND template_id=${templateId} AND grant_status='ACCEPT'`;
    const [counts] = await tx.$queryRaw<
      Array<{ count: bigint; last: Date | null; reserved: bigint }>
    >`
      SELECT count(*) FILTER (WHERE status='SENT') AS count, max(sent_at) FILTER (WHERE status='SENT') AS last,
      count(*) FILTER (WHERE status IN ('RESERVED','UNKNOWN')) AS reserved
      FROM nudge_deliveries WHERE actor_id=${actorId}::uuid AND activity_id=${activity.id}::uuid AND recipient_id=${userId}::uuid AND business_date=${day}::date`;
    const sentToday = Number(counts.count);
    const nextAllowedAt = counts.last ? new Date(counts.last.getTime() + 2 * 60 * 60 * 1000) : null;
    const reason =
      sentToday >= 2
        ? 'DAILY_LIMIT'
        : counts.reserved > 0n
          ? 'IN_PROGRESS'
          : nextAllowedAt && now < nextAllowedAt
            ? 'INTERVAL'
            : !grant?.available
              ? 'NO_SUBSCRIPTION'
              : null;
    return {
      userId,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      hasSubscription: Boolean(grant?.available),
      canSend: !reason,
      reason,
      sentToday,
      nextAllowedAt,
    };
  }

  async candidates(actorId: string, activityId: string, page = 1, pageSize = 20) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw invalid('分页参数无效');
    const activity = await this.activity(actorId, activityId);
    const now = new Date();
    if (
      activity.status !== 'PUBLISHED' ||
      now < activity.startAt ||
      (activity.endAt && now >= activity.endAt)
    )
      throw conflict('当前不可催办');
    if (activity.groupId) {
      const group = await this.db.group.findUnique({
        where: { id: activity.groupId },
        select: { status: true },
      });
      if (group?.status !== 'ACTIVE') throw conflict('圈子不可催办');
    }
    const day = taskBusinessDate(now, activity.timezone);
    const templateId = process.env.WECHAT_REMINDER_TEMPLATE_ID ?? '';
    const ids = await this.eligibleIds(this.db, activity, actorId);
    const items: Candidate[] = [];
    for (const id of ids) {
      const item = await this.status(this.db, actorId, activity, id, day, templateId, now);
      if (item) items.push(item);
    }
    const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
    const avatarUrls = await this.avatars.presentMany(pageItems.map((item) => item.avatarUrl));
    return {
      businessDate: day,
      total: items.length,
      sendableCount: items.filter((item) => item.canSend).length,
      items: pageItems.map((item, index) => ({ ...item, avatarUrl: avatarUrls[index] ?? null })),
      page,
      pageSize,
    };
  }

  private async batch(id: string) {
    const [row] = await this.db.$queryRaw<
      BatchRow[]
    >`SELECT id,status,requested_count,eligible_count,sent_count,failed_count,skipped_count,created_at,completed_at FROM nudge_batches WHERE id=${id}::uuid`;
    const details = await this.db.$queryRaw<
      Array<{ recipient_id: string; status: string; reason: string | null; sent_at: Date | null }>
    >`
      SELECT recipient_id,status,reason,sent_at FROM nudge_deliveries WHERE batch_id=${id}::uuid ORDER BY created_at,recipient_id`;
    return {
      id: row.id,
      status: row.status,
      requestedCount: row.requested_count,
      eligibleCount: row.eligible_count,
      sentCount: row.sent_count,
      failedCount: row.failed_count,
      skippedCount: row.skipped_count,
      createdAt: row.created_at,
      completedAt: row.completed_at,
      details: details.map((item) => ({
        recipientId: item.recipient_id,
        status: item.status,
        reason: item.reason,
        sentAt: item.sent_at,
      })),
    };
  }

  async create(
    actorId: string,
    activityId: string,
    body: CreateNudgeDto,
    key: string | undefined,
    requestId: string,
  ) {
    if (!key || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw invalid('Idempotency-Key 无效');
    if ((body.mode === NudgeMode.SINGLE) !== Boolean(body.recipientId))
      throw invalid('单人模式须传 recipientId，批量模式不得传');
    const activity = await this.activity(actorId, activityId);
    const now = new Date();
    if (
      activity.status !== 'PUBLISHED' ||
      now < activity.startAt ||
      (activity.endAt && now >= activity.endAt)
    )
      throw conflict('当前不可催办');
    if (activity.groupId) {
      const group = await this.db.group.findUnique({
        where: { id: activity.groupId },
        select: { status: true },
      });
      if (group?.status !== 'ACTIVE') throw conflict('圈子不可催办');
    }
    const day = taskBusinessDate(now, activity.timezone);
    if (body.targetDate && body.targetDate !== day) throw invalid('只能催办今日任务');
    const hash = createHash('sha256')
      .update(
        JSON.stringify({ activityId, mode: body.mode, recipientId: body.recipientId ?? null, day }),
      )
      .digest('hex');
    const [replay] = await this.db.$queryRaw<Array<{ id: string; request_hash: string }>>`
      SELECT id,request_hash FROM nudge_batches WHERE actor_id=${actorId}::uuid AND request_key=${key}`;
    if (replay) {
      if (replay.request_hash !== hash) throw conflict('幂等键与原请求不一致');
      return this.batch(replay.id);
    }
    const ids =
      body.mode === NudgeMode.SINGLE
        ? [body.recipientId!]
        : await this.eligibleIds(this.db, activity, actorId);
    if (ids.length > 500) throw conflict('单批最多催办 500 人');
    if (body.mode === NudgeMode.SINGLE) {
      const eligible = await this.eligibleIds(this.db, activity, actorId);
      if (!eligible.includes(body.recipientId!)) throw conflict('目标不是可催办成员');
      const candidate = await this.status(
        this.db,
        actorId,
        activity,
        body.recipientId!,
        day,
        process.env.WECHAT_REMINDER_TEMPLATE_ID ?? '',
        now,
      );
      if (!candidate) throw conflict('目标今日已完成或无需打卡');
    }
    const batchId = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${actorId}),hashtext(${key}))::text`;
      const prior = await tx.$queryRaw<
        Array<{ id: string; request_hash: string }>
      >`SELECT id,request_hash FROM nudge_batches WHERE actor_id=${actorId}::uuid AND request_key=${key}`;
      if (prior.length) {
        if (prior[0].request_hash !== hash) throw conflict('幂等键与原请求不一致');
        return { id: prior[0].id, fresh: false };
      }
      const id = randomUUID();
      await tx.$executeRaw`INSERT INTO nudge_batches (id,actor_id,activity_id,business_date,request_key,request_hash,mode)
        VALUES (${id}::uuid,${actorId}::uuid,${activityId}::uuid,${day}::date,${key},${hash},${body.mode})`;
      await this.audit.write(
        {
          actorId,
          action: 'NUDGE_BATCH_CREATED',
          targetType: 'Activity',
          targetId: activityId,
          requestId,
          metadata: { batchId: id, mode: body.mode, businessDate: day },
        },
        tx,
      );
      return { id, fresh: true };
    });
    if (!batchId.fresh) return this.batch(batchId.id);
    const templateId = process.env.WECHAT_REMINDER_TEMPLATE_ID ?? '';
    for (const recipientId of ids)
      await this.sendOne(batchId.id, actorId, activity, recipientId, day, templateId);
    await this.db.$executeRaw`UPDATE nudge_batches SET status='COMPLETED',completed_at=now(),
      requested_count=${ids.length},eligible_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId.id}::uuid AND status<>'SKIPPED'),
      sent_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId.id}::uuid AND status='SENT'),
      failed_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId.id}::uuid AND status IN ('FAILED','UNKNOWN')),
      skipped_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId.id}::uuid AND status='SKIPPED')
      WHERE id=${batchId.id}::uuid`;
    return this.batch(batchId.id);
  }

  private async sendOne(
    batchId: string,
    actorId: string,
    activity: Activity,
    userId: string,
    day: string,
    templateId: string,
  ) {
    const reserved = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${activity.id}),hashtext(${userId}))::text`;
      const latest = await tx.activity.findUnique({
        where: { id: activity.id },
        include: { group: true },
      });
      let candidate: Candidate | null = null;
      if (
        latest?.status === 'PUBLISHED' &&
        (!latest.endAt || new Date() < latest.endAt) &&
        (!latest.group || latest.group.status === 'ACTIVE')
      )
        candidate = await this.status(tx, actorId, latest, userId, day, templateId, new Date());
      const reason = !templateId
        ? 'TEMPLATE_UNAVAILABLE'
        : !candidate
          ? 'NOT_ELIGIBLE'
          : candidate.reason;
      const id = randomUUID();
      if (reason) {
        await tx.$executeRaw`INSERT INTO nudge_deliveries (id,batch_id,actor_id,activity_id,recipient_id,business_date,template_id,status,reason)
          VALUES (${id}::uuid,${batchId}::uuid,${actorId}::uuid,${activity.id}::uuid,${userId}::uuid,${day}::date,${templateId},'SKIPPED',${reason})`;
        return null;
      }
      const held = await tx.$queryRaw<
        Array<{ user_id: string }>
      >`UPDATE wechat_subscription_grants SET reserved_count=reserved_count+1
        WHERE user_id=${userId}::uuid AND template_id=${templateId} AND grant_status='ACCEPT' AND available_count>reserved_count RETURNING user_id`;
      if (!held.length) {
        await tx.$executeRaw`INSERT INTO nudge_deliveries (id,batch_id,actor_id,activity_id,recipient_id,business_date,template_id,status,reason)
          VALUES (${id}::uuid,${batchId}::uuid,${actorId}::uuid,${activity.id}::uuid,${userId}::uuid,${day}::date,${templateId},'SKIPPED','NO_SUBSCRIPTION')`;
        return null;
      }
      await tx.$executeRaw`INSERT INTO nudge_deliveries (id,batch_id,actor_id,activity_id,recipient_id,business_date,template_id,status)
        VALUES (${id}::uuid,${batchId}::uuid,${actorId}::uuid,${activity.id}::uuid,${userId}::uuid,${day}::date,${templateId},'RESERVED')`;
      return id;
    });
    if (!reserved) return;
    const result = await this.gateway
      .send({
        userId,
        activityId: activity.id,
        businessDate: day,
        templateId,
        purpose: 'NUDGE',
      })
      .catch(() => ({ kind: 'UNKNOWN' as const, code: 'GATEWAY_EXCEPTION' }));
    await this.db.$transaction(async (tx) => {
      const status =
        result.kind === 'SENT' ? 'SENT' : result.kind === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED';
      const reason = result.kind === 'SENT' ? null : result.code;
      await tx.$executeRaw`UPDATE nudge_deliveries SET status=${status},reason=${reason},sent_at=${result.kind === 'SENT' ? new Date() : null},updated_at=now()
        WHERE id=${reserved}::uuid AND status='RESERVED'`;
      if (result.kind === 'SENT')
        // 一次性订阅：发送成功扣减 available_count 并释放预占。
        await tx.$executeRaw`UPDATE wechat_subscription_grants
          SET available_count=GREATEST(available_count-1,0), reserved_count=reserved_count-1
          WHERE user_id=${userId}::uuid AND template_id=${templateId} AND reserved_count>0`;
      else if (result.kind !== 'UNKNOWN')
        await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${userId}::uuid AND template_id=${templateId} AND reserved_count>0`;
    });
  }

  async list(actorId: string, activityId: string, page = 1, pageSize = 20) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw invalid('分页参数无效');
    await this.activity(actorId, activityId);
    const rows = await this.db.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM nudge_batches WHERE actor_id=${actorId}::uuid AND activity_id=${activityId}::uuid ORDER BY created_at DESC,id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const items = [];
    for (const row of rows) items.push(await this.batch(row.id));
    const [count] = await this.db.$queryRaw<
      Array<{ count: bigint }>
    >`SELECT count(*) AS count FROM nudge_batches WHERE actor_id=${actorId}::uuid AND activity_id=${activityId}::uuid`;
    return { items, total: Number(count.count), page, pageSize };
  }

  /**
   * Recover crash-stuck RESERVED deliveries after lease expiry.
   * Marks UNKNOWN + releases grant reservation; never calls the gateway (no auto-resend).
   */
  async recoverStaleReservations(now = new Date(), leaseMs = 120_000): Promise<number> {
    if (!Number.isFinite(leaseMs) || leaseMs < 1_000) leaseMs = 120_000;
    const cutoff = new Date(now.getTime() - leaseMs);
    const recovered = await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; recipient_id: string; template_id: string; batch_id: string }>
      >`WITH stale AS (
          SELECT id FROM nudge_deliveries
          WHERE status='RESERVED' AND updated_at<${cutoff}
          ORDER BY updated_at,id
          LIMIT 50
          FOR UPDATE SKIP LOCKED
        )
        UPDATE nudge_deliveries d
        SET status='UNKNOWN', reason='LEASE_EXPIRED', updated_at=now()
        FROM stale
        WHERE d.id=stale.id AND d.status='RESERVED'
        RETURNING d.id,d.recipient_id,d.template_id,d.batch_id`;
      const batches = new Set<string>();
      for (const row of rows) {
        batches.add(row.batch_id);
        await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${row.recipient_id}::uuid AND template_id=${row.template_id} AND reserved_count>0`;
      }
      for (const batchId of batches) {
        await tx.$executeRaw`UPDATE nudge_batches SET
          failed_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status IN ('FAILED','UNKNOWN')),
          sent_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status='SENT'),
          skipped_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status='SKIPPED'),
          eligible_count=(SELECT count(*) FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status<>'SKIPPED'),
          status=CASE WHEN status='PROCESSING' AND NOT EXISTS (
            SELECT 1 FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status='RESERVED'
          ) THEN 'COMPLETED' ELSE status END,
          completed_at=CASE WHEN status='PROCESSING' AND NOT EXISTS (
            SELECT 1 FROM nudge_deliveries WHERE batch_id=${batchId}::uuid AND status='RESERVED'
          ) THEN COALESCE(completed_at,now()) ELSE completed_at END
          WHERE id=${batchId}::uuid`;
      }
      return rows.length;
    });
    return recovered;
  }
}
