import { randomUUID } from 'node:crypto';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type Activity } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { NOTIFICATION_QUEUE } from '../../infrastructure/queue/queue.constants';
import { CompletionFactService } from '../statistics/completion-fact.service';
import { NotificationGateway } from './notification.gateway';
import { NudgeService } from './nudge.service';
import {
  personalReminderWindow,
  quietAt,
  reminderWindow,
  taskBusinessDate,
} from './reminder.policy';

type IntentRow = {
  id: string;
  activity_id: string;
  purpose: string;
  user_id: string;
  business_date: Date;
  template_id: string;
  status: string;
  attempts: number;
  expires_at: Date;
};

@Injectable()
export class NotificationScheduler implements OnModuleInit {
  constructor(@InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue) {}
  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'notification-scan-v1',
      { every: 60_000 },
      { name: 'scan', data: {}, opts: { removeOnComplete: 10, removeOnFail: 100 } },
    );
  }
}

@Processor(NOTIFICATION_QUEUE, { concurrency: 1 })
export class NotificationWorker extends WorkerHost {
  private readonly logger = new Logger(NotificationWorker.name);
  private readonly facts = new CompletionFactService();
  private warnedMissingTemplate = false;
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly gateway: NotificationGateway,
    private readonly nudges: NudgeService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    void job;
    await this.run(new Date());
  }

  async run(now: Date): Promise<void> {
    const recovered = await this.nudges.recoverStaleReservations(now);
    if (recovered) this.logger.warn({ event: 'nudge_reserved_lease_expired', count: recovered });
    await this.scan(now);
    await this.deliverPending(now);
  }

  async scan(now: Date): Promise<void> {
    const templateId = this.config.get('WECHAT_REMINDER_TEMPLATE_ID', { infer: true });
    if (!templateId) {
      if (!this.warnedMissingTemplate)
        this.logger.warn({ event: 'notification_template_unavailable' });
      this.warnedMissingTemplate = true;
      return;
    }
    await this.scanPersonal(now, templateId);
    let cursor: string | undefined;
    for (;;) {
      const activities = await this.db.activity.findMany({
        where: { type: 'CHECKIN', status: 'PUBLISHED', ...(cursor ? { id: { gt: cursor } } : {}) },
        include: { rule: true, group: true },
        orderBy: { id: 'asc' },
        take: 100,
      });
      if (!activities.length) break;
      for (const activity of activities) {
        const settings = await this.db.$queryRaw<Array<{ incomplete_reminder_enabled: boolean }>>`
          SELECT incomplete_reminder_enabled FROM activity_reminder_settings WHERE activity_id=${activity.id}::uuid`;
        if (
          !settings[0]?.incomplete_reminder_enabled ||
          !activity.rule ||
          (activity.endAt && activity.endAt <= now) ||
          (activity.group && activity.group.status !== 'ACTIVE')
        )
          continue;
        const window = reminderWindow(
          now,
          activity.timezone,
          activity.rule.dailyStartTime,
          activity.rule.dailyEndTime,
        );
        if (!window.due) continue;
        const day = taskBusinessDate(now, activity.timezone);
        await this.scanMembers(activity, day, now, window.expiresAt, templateId);
      }
      cursor = activities[activities.length - 1].id;
      if (activities.length < 100) break;
    }
  }

  private async scanPersonal(now: Date, templateId: string) {
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.db.$queryRaw<
        Array<{
          id: string;
          user_id: string;
          activity_id: string;
          remind_time: string;
          timezone: string;
          weekdays: number[];
          skip_when_completed: boolean;
        }>
      >`
        SELECT id::text,user_id::text,activity_id::text,to_char(remind_time,'HH24:MI') AS remind_time,timezone,weekdays,skip_when_completed
        FROM reminder_rules WHERE enabled=true AND (${cursor ?? null}::uuid IS NULL OR id>${cursor ?? null}::uuid)
        ORDER BY id LIMIT 100`;
      if (!rows.length) break;
      for (const row of rows) {
        try {
          const window = personalReminderWindow(now, row.timezone, row.remind_time, row.weekdays);
          if (!window.due) continue;
          const activity = await this.db.activity.findUnique({
            where: { id: row.activity_id },
            include: { group: true },
          });
          if (
            !activity ||
            activity.status !== 'PUBLISHED' ||
            now < activity.startAt ||
            (activity.endAt && now >= activity.endAt) ||
            (activity.group && activity.group.status !== 'ACTIVE')
          )
            continue;
          const day = taskBusinessDate(now, activity.timezone);
          await this.createPersonalIntent(row, activity, day, now, window.expiresAt, templateId);
        } catch (error) {
          this.logger.error({
            event: 'personal_reminder_candidate_failed',
            ruleId: row.id,
            reason: error instanceof Error ? error.name : 'UNKNOWN',
          });
        }
      }
      cursor = rows[rows.length - 1].id;
      if (rows.length < 100) break;
    }
  }

  private async createPersonalIntent(
    rule: {
      user_id: string;
      activity_id: string;
      skip_when_completed: boolean;
      timezone: string;
      remind_time: string;
      weekdays: number[];
    },
    activity: Activity,
    day: string,
    now: Date,
    expiresAt: Date,
    templateId: string,
  ) {
    await this.db.$transaction(
      async (tx) => {
        const current = await tx.$queryRaw<
          Array<{
            enabled: boolean;
            remind_time: string;
            timezone: string;
            weekdays: number[];
            skip_when_completed: boolean;
          }>
        >`
        SELECT enabled,to_char(remind_time,'HH24:MI') AS remind_time,timezone,weekdays,skip_when_completed
        FROM reminder_rules WHERE user_id=${rule.user_id}::uuid AND activity_id=${activity.id}::uuid`;
        if (
          !current[0]?.enabled ||
          current[0].remind_time !== rule.remind_time ||
          current[0].timezone !== rule.timezone ||
          !personalReminderWindow(
            now,
            current[0].timezone,
            current[0].remind_time,
            current[0].weekdays,
          ).due
        )
          return;
        const latest = await tx.activity.findUnique({
          where: { id: activity.id },
          include: { group: true },
        });
        if (
          !latest ||
          latest.status !== 'PUBLISHED' ||
          now < latest.startAt ||
          (latest.endAt && now >= latest.endAt) ||
          (latest.group && latest.group.status !== 'ACTIVE')
        )
          return;
        const user = await tx.user.findUnique({
          where: { id: rule.user_id },
          select: { status: true },
        });
        if (user?.status !== 'ACTIVE') return;
        if (latest.groupId) {
          const gm = await tx.groupMember.findUnique({
            where: { groupId_userId: { groupId: latest.groupId, userId: rule.user_id } },
          });
          if (gm?.status !== 'ACTIVE') return;
        }
        if (!latest.groupId || !latest.openToMembers) {
          const am = await tx.activityMember.findUnique({
            where: { activityId_userId: { activityId: activity.id, userId: rule.user_id } },
          });
          if (am?.status !== 'ACTIVE') return;
        }
        const preference = await tx.$queryRaw<Array<{ timezone: string }>>`
        SELECT timezone FROM user_reminder_preferences WHERE user_id=${rule.user_id}::uuid`;
        if (quietAt(now, preference[0]?.timezone ?? 'Asia/Shanghai')) return;
        const fact = await this.facts.task(tx, activity.id, rule.user_id, day);
        if (!fact?.required || (current[0].skip_when_completed && fact.completed)) return;
        const existing = await tx.$queryRaw<
          Array<{ id: string; purpose: string; status: string; template_id: string }>
        >`
        SELECT id,purpose,status,template_id FROM notification_intents
        WHERE activity_id=${activity.id}::uuid AND user_id=${rule.user_id}::uuid AND business_date=${day}::date
          AND purpose IN ('INCOMPLETE_REMINDER','PERSONAL_REMINDER') FOR UPDATE`;
        if (
          existing.some((item) => item.purpose === 'PERSONAL_REMINDER' || item.status !== 'PENDING')
        )
          return;
        for (const item of existing) {
          await tx.$executeRaw`UPDATE notification_intents SET status='SKIPPED',skip_reason='SKIPPED_DEDUP_M6',updated_at=now() WHERE id=${item.id}::uuid AND status='PENDING'`;
          await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
            WHERE user_id=${rule.user_id}::uuid AND template_id=${item.template_id} AND reserved_count>0`;
        }
        const reserved = await tx.$queryRaw<Array<{ user_id: string }>>`
        UPDATE wechat_subscription_grants SET reserved_count=reserved_count+1
        WHERE user_id=${rule.user_id}::uuid AND template_id=${templateId} AND grant_status='ACCEPT'
          AND available_count>reserved_count RETURNING user_id`;
        if (!reserved.length) {
          if (existing.length) throw new Error('PERSONAL_REMINDER_RESERVATION_FAILED');
          return;
        }
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO notification_intents
        (id,purpose,activity_id,user_id,business_date,template_id,trigger_at,expires_at,next_attempt_at)
        VALUES (${randomUUID()}::uuid,'PERSONAL_REMINDER',${activity.id}::uuid,${rule.user_id}::uuid,${day}::date,${templateId},${now},${expiresAt},${now})
        ON CONFLICT (channel,purpose,activity_id,user_id,business_date) DO NOTHING RETURNING id`;
        if (!inserted.length) {
          await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${rule.user_id}::uuid AND template_id=${templateId} AND reserved_count>0`;
          return;
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async scanMembers(
    activity: Activity,
    day: string,
    now: Date,
    expiresAt: Date,
    templateId: string,
  ) {
    let cursor: string | undefined;
    for (;;) {
      const rows =
        activity.groupId && activity.openToMembers
          ? await this.db.$queryRaw<Array<{ user_id: string }>>`
          SELECT gm.user_id FROM group_members gm JOIN users u ON u.id=gm.user_id
          WHERE gm.group_id=${activity.groupId}::uuid AND gm.status='ACTIVE' AND u.status='ACTIVE'
            AND (${cursor ?? null}::uuid IS NULL OR gm.user_id>${cursor ?? null}::uuid)
          ORDER BY gm.user_id LIMIT 100`
          : await this.db.$queryRaw<Array<{ user_id: string }>>`
          SELECT am.user_id FROM activity_members am JOIN users u ON u.id=am.user_id
          ${activity.groupId ? Prisma.sql`JOIN group_members gm ON gm.group_id=${activity.groupId}::uuid AND gm.user_id=am.user_id AND gm.status='ACTIVE'` : Prisma.empty}
          WHERE am.activity_id=${activity.id}::uuid AND am.status='ACTIVE' AND u.status='ACTIVE'
            AND (${cursor ?? null}::uuid IS NULL OR am.user_id>${cursor ?? null}::uuid)
          ORDER BY am.user_id LIMIT 100`;
      if (!rows.length) break;
      for (const row of rows) {
        try {
          await this.createIntent(activity, row.user_id, day, now, expiresAt, templateId);
        } catch (error) {
          this.logger.error({
            event: 'notification_candidate_failed',
            activityId: activity.id,
            reason: error instanceof Error ? error.name : 'UNKNOWN',
          });
        }
      }
      cursor = rows[rows.length - 1].user_id;
      if (rows.length < 100) break;
    }
  }

  private async createIntent(
    activity: Activity,
    userId: string,
    day: string,
    now: Date,
    expiresAt: Date,
    templateId: string,
  ) {
    await this.db.$transaction(
      async (tx) => {
        const existing = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM notification_intents WHERE activity_id=${activity.id}::uuid AND user_id=${userId}::uuid
          AND business_date=${day}::date AND purpose IN ('INCOMPLETE_REMINDER','PERSONAL_REMINDER') LIMIT 1`;
        if (existing.length) return;
        const preference = await tx.$queryRaw<
          Array<{ incomplete_opt_out: boolean; timezone: string }>
        >`
        SELECT incomplete_opt_out,timezone FROM user_reminder_preferences WHERE user_id=${userId}::uuid`;
        if (
          preference[0]?.incomplete_opt_out ||
          quietAt(now, preference[0]?.timezone ?? 'Asia/Shanghai')
        )
          return;
        const current = await tx.activity.findUnique({
          where: { id: activity.id },
          select: { groupId: true, openToMembers: true, status: true },
        });
        if (!current || current.status !== 'PUBLISHED') return;
        if (current.groupId) {
          const gm = await tx.groupMember.findUnique({
            where: { groupId_userId: { groupId: current.groupId, userId } },
          });
          if (gm?.status !== 'ACTIVE') return;
        }
        if (!current.groupId || !current.openToMembers) {
          const am = await tx.activityMember.findUnique({
            where: { activityId_userId: { activityId: activity.id, userId } },
          });
          if (am?.status !== 'ACTIVE') return;
        }
        const fact = await this.facts.task(tx, activity.id, userId, day);
        if (!fact?.required || fact.completed) return;
        const reserved = await tx.$queryRaw<Array<{ user_id: string }>>`
        UPDATE wechat_subscription_grants SET reserved_count=reserved_count+1
        WHERE user_id=${userId}::uuid AND template_id=${templateId} AND grant_status='ACCEPT'
          AND available_count>reserved_count RETURNING user_id`;
        if (!reserved.length) return;
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO notification_intents
        (id,purpose,activity_id,user_id,business_date,template_id,trigger_at,expires_at,next_attempt_at)
        VALUES (${randomUUID()}::uuid,'INCOMPLETE_REMINDER',${activity.id}::uuid,${userId}::uuid,${day}::date,${templateId},${now},${expiresAt},${now})
        ON CONFLICT (channel,purpose,activity_id,user_id,business_date) DO NOTHING RETURNING id`;
        if (!inserted.length) {
          await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${userId}::uuid AND template_id=${templateId} AND reserved_count>0`;
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async deliverPending(now: Date): Promise<void> {
    await this.db
      .$executeRaw`UPDATE notification_intents SET status='UNKNOWN',error_code='LEASE_EXPIRED',updated_at=now()
      WHERE status='SENDING' AND locked_until<${now}`;
    const pending = await this.db.$queryRaw<IntentRow[]>`
      SELECT id,activity_id,purpose,user_id,business_date,template_id,status,attempts,expires_at
      FROM notification_intents WHERE status='PENDING' AND next_attempt_at<=${now}
      ORDER BY next_attempt_at,id LIMIT 20`;
    if (pending.length)
      this.logger.log({ event: 'notification_pending_batch', count: pending.length });
    for (const intent of pending) await this.deliver(intent, now);
  }

  private async skip(tx: Prisma.TransactionClient, intent: IntentRow, reason: string) {
    await tx.$executeRaw`UPDATE notification_intents SET status='SKIPPED',skip_reason=${reason},updated_at=now() WHERE id=${intent.id}::uuid AND status='PENDING'`;
    await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
      WHERE user_id=${intent.user_id}::uuid AND template_id=${intent.template_id} AND reserved_count>0`;
    this.logger.log({ event: 'notification_skipped', intentId: intent.id, reason });
  }

  private async deliver(intent: IntentRow, now: Date) {
    const claimed = await this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<IntentRow[]>`
        SELECT id,activity_id,purpose,user_id,business_date,template_id,status,attempts,expires_at
        FROM notification_intents WHERE id=${intent.id}::uuid FOR UPDATE`;
      if (locked[0]?.status !== 'PENDING') return false;
      const current = locked[0];
      const activity = await tx.activity.findUnique({
        where: { id: current.activity_id },
        include: { rule: true, group: true },
      });
      const setting = await tx.$queryRaw<Array<{ incomplete_reminder_enabled: boolean }>>`
        SELECT incomplete_reminder_enabled FROM activity_reminder_settings WHERE activity_id=${current.activity_id}::uuid`;
      const user = await tx.user.findUnique({
        where: { id: current.user_id },
        select: { status: true },
      });
      const groupMembership = activity?.groupId
        ? await tx.groupMember.findUnique({
            where: { groupId_userId: { groupId: activity.groupId, userId: current.user_id } },
          })
        : null;
      const activityMembership = await tx.activityMember.findUnique({
        where: { activityId_userId: { activityId: current.activity_id, userId: current.user_id } },
      });
      const personalRule =
        current.purpose === 'PERSONAL_REMINDER'
          ? await tx.$queryRaw<
              Array<{
                enabled: boolean;
                remind_time: string;
                timezone: string;
                weekdays: number[];
                skip_when_completed: boolean;
              }>
            >`
          SELECT enabled,to_char(remind_time,'HH24:MI') AS remind_time,timezone,weekdays,skip_when_completed
          FROM reminder_rules WHERE activity_id=${current.activity_id}::uuid AND user_id=${current.user_id}::uuid`
          : [];
      const eligible = activity?.groupId
        ? groupMembership?.status === 'ACTIVE' &&
          (activity.openToMembers || activityMembership?.status === 'ACTIVE')
        : activityMembership?.status === 'ACTIVE';
      const preference = await tx.$queryRaw<
        Array<{ incomplete_opt_out: boolean; timezone: string }>
      >`
        SELECT incomplete_opt_out,timezone FROM user_reminder_preferences WHERE user_id=${current.user_id}::uuid`;
      let reason: string | null = null;
      // 成员失效优先于过期/窗口，避免退圈场景被误记 WINDOW_EXPIRED
      if (user?.status !== 'ACTIVE' || !eligible) reason = 'MEMBERSHIP_INACTIVE';
      else if (
        !activity ||
        activity.status !== 'PUBLISHED' ||
        (activity.endAt && activity.endAt <= now) ||
        (activity.group && activity.group.status !== 'ACTIVE') ||
        (current.purpose !== 'PERSONAL_REMINDER' && !setting[0]?.incomplete_reminder_enabled)
      )
        reason = 'RULE_DISABLED';
      else if (current.expires_at <= now) reason = 'WINDOW_EXPIRED';
      else if (
        current.purpose === 'PERSONAL_REMINDER'
          ? !personalRule[0]?.enabled ||
            !personalReminderWindow(
              now,
              personalRule[0].timezone,
              personalRule[0].remind_time,
              personalRule[0].weekdays,
            ).due
          : !activity.rule ||
            !reminderWindow(
              now,
              activity.timezone,
              activity.rule.dailyStartTime,
              activity.rule.dailyEndTime,
            ).due
      )
        reason = 'WINDOW_EXPIRED';
      else if (
        (current.purpose !== 'PERSONAL_REMINDER' && preference[0]?.incomplete_opt_out) ||
        quietAt(now, preference[0]?.timezone ?? 'Asia/Shanghai')
      )
        reason = 'QUIET_OR_OPT_OUT';
      else {
        const fact = await this.facts.task(
          tx,
          current.activity_id,
          current.user_id,
          current.business_date.toISOString().slice(0, 10),
        );
        if (
          !fact?.required ||
          (current.purpose === 'PERSONAL_REMINDER'
            ? personalRule[0].skip_when_completed && fact.completed
            : fact.completed)
        )
          reason = 'COMPLETED_OR_NOT_REQUIRED';
      }
      if (reason) {
        await this.skip(tx, current, reason);
        return false;
      }
      await tx.$executeRaw`UPDATE notification_intents SET status='SENDING',attempts=attempts+1,
        locked_until=${new Date(now.getTime() + 60_000)},updated_at=now() WHERE id=${current.id}::uuid`;
      return true;
    });
    if (!claimed) return;
    const started = Date.now();
    const result = await this.gateway
      .send({
        userId: intent.user_id,
        activityId: intent.activity_id,
        businessDate: intent.business_date.toISOString().slice(0, 10),
        templateId: intent.template_id,
        purpose: intent.purpose,
      })
      .catch(() => ({ kind: 'UNKNOWN' as const, code: 'GATEWAY_EXCEPTION' }));
    let confirmedSent = false;
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO notification_attempts (id,intent_id,result_code,duration_ms)
        VALUES (${randomUUID()}::uuid,${intent.id}::uuid,${result.kind === 'SENT' ? 'SENT' : result.code},${Date.now() - started})`;
      if (result.kind === 'SENT') {
        const changed = await tx.$queryRaw<
          Array<{ id: string }>
        >`UPDATE notification_intents SET status='SENT',error_code=NULL,skip_reason=NULL,locked_until=NULL,updated_at=now()
          WHERE id=${intent.id}::uuid AND status='SENDING' RETURNING id`;
        // 一次性订阅：发送成功扣减 available_count 并释放预占。
        if (changed.length)
          await tx.$executeRaw`UPDATE wechat_subscription_grants
          SET available_count=GREATEST(available_count-1,0), reserved_count=reserved_count-1
          WHERE user_id=${intent.user_id}::uuid AND template_id=${intent.template_id} AND reserved_count>0`;
        confirmedSent = changed.length > 0;
      } else if (result.kind === 'UNKNOWN') {
        await tx.$executeRaw`UPDATE notification_intents SET status='UNKNOWN',error_code=${result.code},locked_until=NULL,updated_at=now()
          WHERE id=${intent.id}::uuid AND status='SENDING'`;
        this.logger.warn({ event: 'notification_unknown', intentId: intent.id, code: result.code });
      } else if (
        result.kind === 'RETRY' &&
        intent.attempts < 4 &&
        intent.expires_at > new Date(now.getTime() + 30_000)
      ) {
        await tx.$executeRaw`UPDATE notification_intents SET status='PENDING',error_code=${result.code},locked_until=NULL,
          next_attempt_at=${new Date(now.getTime() + 30_000 * 2 ** intent.attempts)},updated_at=now() WHERE id=${intent.id}::uuid AND status='SENDING'`;
      } else {
        const status =
          result.code === 'TEMPLATE_UNAVAILABLE'
            ? 'SKIPPED'
            : result.kind === 'FAILED'
              ? 'FAILED'
              : 'DEAD_LETTER';
        const changed = await tx.$queryRaw<
          Array<{ id: string }>
        >`UPDATE notification_intents SET status=${status},error_code=${result.code},locked_until=NULL,updated_at=now()
          WHERE id=${intent.id}::uuid AND status='SENDING' RETURNING id`;
        if (changed.length)
          await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${intent.user_id}::uuid AND template_id=${intent.template_id} AND reserved_count>0`;
        this.logger.warn({
          event: 'notification_delivery_failed',
          intentId: intent.id,
          status,
          code: result.code,
        });
      }
    });
    // Do not announce a persisted success before its transaction has committed.
    if (confirmedSent) this.logger.log({ event: 'notification_sent', intentId: intent.id });
  }
}
