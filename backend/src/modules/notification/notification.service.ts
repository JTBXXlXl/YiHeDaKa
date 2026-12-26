import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { validTimezone } from '../activity/activity-rule.policy';
import type {
  PersonalReminderRuleDto,
  ReminderSettingsDto,
  SubscriptionReceiptDto,
} from './notification.dto';
import { NotificationGateway, type NotificationDelivery } from './notification.gateway';

type TestSendReceipt = {
  template_id: string;
  delivery_status: NotificationDelivery['kind'] | 'SENDING' | null;
  delivery_code: string | null;
  delivery_available_count: number | null;
};

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '订阅参数无效', HttpStatus.BAD_REQUEST);

@Injectable()
export class NotificationService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly gateway: NotificationGateway,
  ) {}

  private async assertRuleAccess(tx: Prisma.TransactionClient, userId: string, activityId: string) {
    const activity = await tx.activity.findUnique({
      where: { id: activityId },
      select: {
        type: true,
        status: true,
        groupId: true,
        openToMembers: true,
        members: { where: { userId }, select: { status: true } },
        group: {
          select: { status: true, members: { where: { userId }, select: { status: true } } },
        },
      },
    });
    if (!activity || activity.type !== 'CHECKIN' || activity.status !== 'PUBLISHED') throw hidden();
    const activeActivityMember = activity.members[0]?.status === 'ACTIVE';
    if (activity.groupId) {
      if (
        activity.group?.status !== 'ACTIVE' ||
        activity.group.members[0]?.status !== 'ACTIVE' ||
        (!activity.openToMembers && !activeActivityMember)
      )
        throw hidden();
    } else if (!activeActivityMember) throw hidden();
  }

  async rule(userId: string, activityId: string) {
    await this.assertRuleAccess(this.db, userId, activityId);
    const rows = await this.db.$queryRaw<
      Array<{
        enabled: boolean;
        remind_time: string;
        timezone: string;
        weekdays: number[];
        skip_when_completed: boolean;
      }>
    >`
      SELECT enabled, to_char(remind_time,'HH24:MI') AS remind_time, timezone, weekdays, skip_when_completed
      FROM reminder_rules WHERE user_id=${userId}::uuid AND activity_id=${activityId}::uuid`;
    if (!rows.length) return null;
    const row = rows[0];
    return {
      activityId,
      enabled: row.enabled,
      remindTime: row.remind_time,
      timezone: row.timezone,
      weekdays: row.weekdays,
      skipWhenCompleted: row.skip_when_completed,
    };
  }

  async putRule(
    userId: string,
    activityId: string,
    body: PersonalReminderRuleDto,
    requestId: string,
  ) {
    const timezone = validTimezone(body.timezone);
    const weekdays = [...(body.weekdays ?? [])].sort((a, b) => a - b);
    return this.db.$transaction(async (tx) => {
      await this.assertRuleAccess(tx, userId, activityId);
      await tx.$executeRaw`INSERT INTO reminder_rules
        (id,user_id,activity_id,enabled,remind_time,timezone,weekdays,skip_when_completed)
        VALUES (${randomUUID()}::uuid,${userId}::uuid,${activityId}::uuid,${body.enabled},${body.remindTime}::time,${timezone},${weekdays}::smallint[],${body.skipWhenCompleted ?? true})
        ON CONFLICT (user_id,activity_id) DO UPDATE SET enabled=EXCLUDED.enabled,
          remind_time=EXCLUDED.remind_time,timezone=EXCLUDED.timezone,weekdays=EXCLUDED.weekdays,
          skip_when_completed=EXCLUDED.skip_when_completed,updated_at=now()`;
      await this.audit.write(
        {
          actorId: userId,
          action: 'PERSONAL_REMINDER_RULE_UPSERTED',
          targetType: 'Activity',
          targetId: activityId,
          requestId,
          metadata: {
            enabled: body.enabled,
            remindTime: body.remindTime,
            timezone,
            weekdays,
            skipWhenCompleted: body.skipWhenCompleted ?? true,
          },
        },
        tx,
      );
      return {
        activityId,
        enabled: body.enabled,
        remindTime: body.remindTime,
        timezone,
        weekdays,
        skipWhenCompleted: body.skipWhenCompleted ?? true,
      };
    });
  }

  async deleteRule(userId: string, activityId: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      await this.assertRuleAccess(tx, userId, activityId);
      await tx.$executeRaw`DELETE FROM reminder_rules WHERE user_id=${userId}::uuid AND activity_id=${activityId}::uuid`;
      await this.audit.write(
        {
          actorId: userId,
          action: 'PERSONAL_REMINDER_RULE_DELETED',
          targetType: 'Activity',
          targetId: activityId,
          requestId,
        },
        tx,
      );
      return { activityId, enabled: false };
    });
  }

  async settings(actorId: string, activityId: string) {
    const activity = await this.db.activity.findUnique({
      where: { id: activityId },
      select: { ownerId: true, type: true },
    });
    if (!activity || activity.ownerId !== actorId || activity.type !== 'CHECKIN') throw hidden();
    const rows = await this.db.$queryRaw<
      Array<{ system_push_enabled: boolean; incomplete_reminder_enabled: boolean }>
    >`
      SELECT system_push_enabled,incomplete_reminder_enabled FROM activity_reminder_settings WHERE activity_id=${activityId}::uuid`;
    return {
      systemPushEnabled: rows[0]?.system_push_enabled ?? false,
      incompleteReminderEnabled: rows[0]?.incomplete_reminder_enabled ?? false,
    };
  }

  async updateSettings(
    actorId: string,
    activityId: string,
    body: ReminderSettingsDto,
    requestId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      const activity = await tx.activity.findUnique({
        where: { id: activityId },
        select: { ownerId: true, type: true },
      });
      if (!activity || activity.ownerId !== actorId || activity.type !== 'CHECKIN') throw hidden();
      await tx.$executeRaw`INSERT INTO activity_reminder_settings (activity_id,system_push_enabled,incomplete_reminder_enabled,updated_by)
        VALUES (${activityId}::uuid,${body.systemPushEnabled},${body.incompleteReminderEnabled},${actorId}::uuid)
        ON CONFLICT (activity_id) DO UPDATE SET system_push_enabled=EXCLUDED.system_push_enabled,
        incomplete_reminder_enabled=EXCLUDED.incomplete_reminder_enabled,updated_by=EXCLUDED.updated_by,updated_at=now()`;
      await this.audit.write(
        {
          actorId,
          action: 'REMINDER_SETTINGS_UPDATED',
          targetType: 'ACTIVITY',
          targetId: activityId,
          requestId,
          metadata: {
            systemPushEnabled: body.systemPushEnabled,
            incompleteReminderEnabled: body.incompleteReminderEnabled,
          },
        },
        tx,
      );
      return {
        systemPushEnabled: body.systemPushEnabled,
        incompleteReminderEnabled: body.incompleteReminderEnabled,
      };
    });
  }

  async recordSubscription(
    userId: string,
    body: SubscriptionReceiptDto,
    key: string | undefined,
    requestId: string,
  ) {
    if (!key || key.length < 8 || key.length > 80) throw invalid();
    return this.db.$transaction(
      async (tx) => {
        const previous = await tx.$queryRaw<Array<{ template_id: string; grant_status: string }>>`
        SELECT template_id,grant_status FROM wechat_subscription_receipts WHERE user_id=${userId}::uuid AND request_key=${key}`;
        if (
          previous.length &&
          (previous.length !== 1 ||
            previous[0].template_id !== body.templateId ||
            previous[0].grant_status !== body.grantStatus)
        )
          throw new AppException(ErrorCode.CONFLICT, '幂等键与原请求不一致', HttpStatus.CONFLICT);
        if (!previous.length) {
          await tx.$executeRaw`INSERT INTO wechat_subscription_receipts (id,user_id,template_id,request_key,grant_status)
          VALUES (${randomUUID()}::uuid,${userId}::uuid,${body.templateId},${key},${body.grantStatus})`;
          // 一次性订阅：每次 ACCEPT +1 可发次数；发送成功扣减（见 worker/nudge）。
          const grantQuota = body.grantStatus === 'ACCEPT' ? 1 : 0;
          await tx.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count)
          VALUES (${userId}::uuid,${body.templateId},${body.grantStatus},${grantQuota})
          ON CONFLICT (user_id,template_id) DO UPDATE SET grant_status=EXCLUDED.grant_status,
          available_count=CASE
            WHEN EXCLUDED.grant_status='ACCEPT' THEN wechat_subscription_grants.available_count + 1
            ELSE wechat_subscription_grants.available_count
          END,last_authorized_at=now()`;
          await this.audit.write(
            {
              actorId: userId,
              action: 'WECHAT_SUBSCRIPTION_RECORDED',
              targetType: 'USER',
              targetId: userId,
              requestId,
              metadata: { grantStatus: body.grantStatus },
            },
            tx,
          );
        }
        const rows = await tx.$queryRaw<
          Array<{ grant_status: string; available_count: number; reserved_count: number }>
        >`
        SELECT grant_status,available_count,reserved_count FROM wechat_subscription_grants WHERE user_id=${userId}::uuid AND template_id=${body.templateId}`;
        return {
          templateId: body.templateId,
          grantStatus: rows[0].grant_status,
          availableCount: rows[0].available_count - rows[0].reserved_count,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async me(userId: string) {
    const [grants, preferences, rules, deliveries] = await Promise.all([
      this.db.$queryRaw<
        Array<{
          template_id: string;
          grant_status: string;
          available_count: number;
          reserved_count: number;
        }>
      >`
        SELECT template_id,grant_status,available_count,reserved_count FROM wechat_subscription_grants WHERE user_id=${userId}::uuid`,
      this.db.$queryRaw<Array<{ incomplete_opt_out: boolean; timezone: string }>>`
        SELECT incomplete_opt_out,timezone FROM user_reminder_preferences WHERE user_id=${userId}::uuid`,
      this.db.$queryRaw<
        Array<{
          activity_id: string;
          enabled: boolean;
          remind_time: string;
          timezone: string;
          weekdays: number[];
          skip_when_completed: boolean;
        }>
      >`
        SELECT r.activity_id,r.enabled,to_char(r.remind_time,'HH24:MI') AS remind_time,r.timezone,r.weekdays,r.skip_when_completed
        FROM reminder_rules r JOIN activities a ON a.id=r.activity_id
        WHERE r.user_id=${userId}::uuid AND a.status='PUBLISHED' ORDER BY r.updated_at DESC`,
      this.db.$queryRaw<
        Array<{
          activity_id: string;
          purpose: string;
          business_date: Date;
          status: string;
          skip_reason: string | null;
          error_code: string | null;
          attempts: number;
          updated_at: Date;
        }>
      >`
        SELECT activity_id,purpose,business_date,status,skip_reason,error_code,attempts,updated_at
        FROM notification_intents WHERE user_id=${userId}::uuid AND purpose IN ('PERSONAL_REMINDER','INCOMPLETE_REMINDER')
        ORDER BY updated_at DESC LIMIT 50`,
    ]);
    return {
      incompleteOptOut: preferences[0]?.incomplete_opt_out ?? false,
      timezone: preferences[0]?.timezone ?? 'Asia/Shanghai',
      deliveries: deliveries.map((row) => ({
        activityId: row.activity_id,
        purpose: row.purpose,
        businessDate: row.business_date.toISOString().slice(0, 10),
        status: row.status,
        skipReason: row.skip_reason,
        errorCode: row.error_code,
        attempts: row.attempts,
        updatedAt: row.updated_at,
      })),
      rules: rules.map((row) => ({
        activityId: row.activity_id,
        enabled: row.enabled,
        remindTime: row.remind_time,
        timezone: row.timezone,
        weekdays: row.weekdays,
        skipWhenCompleted: row.skip_when_completed,
      })),
      subscriptions: grants.map((row) => ({
        templateId: row.template_id,
        grantStatus: row.grant_status,
        availableCount: row.available_count - row.reserved_count,
      })),
    };
  }

  async preference(userId: string, incompleteOptOut: boolean, requestId: string) {
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO user_reminder_preferences (user_id,incomplete_opt_out)
        VALUES (${userId}::uuid,${incompleteOptOut}) ON CONFLICT (user_id) DO UPDATE SET incomplete_opt_out=EXCLUDED.incomplete_opt_out,updated_at=now()`;
      await this.audit.write(
        {
          actorId: userId,
          action: 'REMINDER_PREFERENCE_UPDATED',
          targetType: 'USER',
          targetId: userId,
          requestId,
          metadata: { incompleteOptOut },
        },
        tx,
      );
    });
    return this.me(userId);
  }

  async timezone(userId: string, timezone: string) {
    const valid = validTimezone(timezone);
    await this.db
      .$executeRaw`INSERT INTO user_reminder_preferences (user_id,timezone) VALUES (${userId}::uuid,${valid})
      ON CONFLICT (user_id) DO UPDATE SET timezone=EXCLUDED.timezone,updated_at=now()`;
    return this.me(userId);
  }

  /** 本人诊断推送：先占用额度，再经微信网关发一条测试消息。 */
  async testSend(userId: string, key: string | undefined, requestId: string) {
    if (!key || key.length < 8 || key.length > 80) throw invalid();
    const templateId = String(process.env.WECHAT_REMINDER_TEMPLATE_ID || '').trim();

    const operationKey = `test-send:${key}`;
    const reserved = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}),hashtext(${operationKey}))::text`;
      const prior = await tx.$queryRaw<TestSendReceipt[]>`
        SELECT template_id,delivery_status,delivery_code,delivery_available_count
        FROM wechat_subscription_receipts WHERE user_id=${userId}::uuid AND request_key=${operationKey}`;
      if (prior.length) {
        if (prior.length !== 1)
          throw new AppException(ErrorCode.CONFLICT, '幂等键与原请求不一致', HttpStatus.CONFLICT);
        const receipt = prior[0];
        if (receipt.delivery_status === null) {
          // Old receipts prove reservation, not successful delivery. Never resend them.
          receipt.delivery_status = 'UNKNOWN';
          receipt.delivery_code = 'LEGACY_RESULT_UNAVAILABLE';
          receipt.delivery_available_count = await this.quota(userId, receipt.template_id, tx);
          await tx.$executeRaw`UPDATE wechat_subscription_receipts
            SET delivery_status='UNKNOWN',delivery_code=${receipt.delivery_code},delivery_available_count=${receipt.delivery_available_count}
            WHERE user_id=${userId}::uuid AND request_key=${operationKey} AND template_id=${receipt.template_id}`;
        }
        return { replay: true as const, result: this.testSendResult(receipt) };
      }
      if (!templateId) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          '提醒模板未配置',
          HttpStatus.BAD_REQUEST,
        );
      }

      const held = await tx.$queryRaw<Array<{ available_count: number; reserved_count: number }>>`
        UPDATE wechat_subscription_grants SET reserved_count=reserved_count+1
        WHERE user_id=${userId}::uuid AND template_id=${templateId}
          AND grant_status='ACCEPT' AND available_count>reserved_count
        RETURNING available_count,reserved_count`;
      if (!held.length)
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          '暂无可用订阅次数，请先允许订阅授权',
          HttpStatus.BAD_REQUEST,
        );
      await tx.$executeRaw`INSERT INTO wechat_subscription_receipts
        (id,user_id,template_id,request_key,grant_status,delivery_status,delivery_code,delivery_available_count)
        VALUES (${randomUUID()}::uuid,${userId}::uuid,${templateId},${operationKey},'ACCEPT','SENDING','DELIVERY_IN_PROGRESS',${held[0].available_count - held[0].reserved_count})`;
      await this.audit.write(
        {
          actorId: userId,
          action: 'WECHAT_SUBSCRIPTION_TEST_SEND',
          targetType: 'USER',
          targetId: userId,
          requestId,
          metadata: { templateId },
        },
        tx,
      );
      return { replay: false as const };
    });
    if (reserved.replay) return reserved.result;

    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: { nickname: true },
    });
    const result = await this.gateway
      .sendProbe({ userId, templateId, nickname: user?.nickname })
      .catch(() => ({ kind: 'UNKNOWN' as const, code: 'GATEWAY_EXCEPTION' }));

    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}),hashtext(${operationKey}))::text`;
      const [receipt] = await tx.$queryRaw<TestSendReceipt[]>`
        SELECT template_id,delivery_status,delivery_code,delivery_available_count
        FROM wechat_subscription_receipts WHERE user_id=${userId}::uuid
          AND request_key=${operationKey} AND template_id=${templateId} FOR UPDATE`;
      if (!receipt)
        throw new AppException(ErrorCode.CONFLICT, '发送记录已变化', HttpStatus.CONFLICT);
      if (receipt.delivery_status !== 'SENDING') return this.testSendResult(receipt);
      if (result.kind === 'SENT') {
        await tx.$executeRaw`UPDATE wechat_subscription_grants
          SET available_count=available_count-1,reserved_count=reserved_count-1
          WHERE user_id=${userId}::uuid AND template_id=${templateId} AND reserved_count>0`;
      } else if (result.kind !== 'UNKNOWN') {
        await tx.$executeRaw`UPDATE wechat_subscription_grants SET reserved_count=reserved_count-1
          WHERE user_id=${userId}::uuid AND template_id=${templateId} AND reserved_count>0`;
      }
      const availableCount = await this.quota(userId, templateId, tx);
      const code = result.kind === 'SENT' ? null : result.code;
      // Result and quota accounting commit together; a replay never calls the gateway.
      await tx.$executeRaw`UPDATE wechat_subscription_receipts
        SET delivery_status=${result.kind},delivery_code=${code},delivery_available_count=${availableCount}
        WHERE user_id=${userId}::uuid AND request_key=${operationKey} AND template_id=${templateId}`;
      return { status: result.kind, code, availableCount };
    });
  }

  private testSendResult(receipt: TestSendReceipt) {
    return {
      status:
        receipt.delivery_status === 'SENDING' || receipt.delivery_status === null
          ? ('UNKNOWN' as const)
          : receipt.delivery_status,
      code:
        receipt.delivery_status === 'SENT' ? null : receipt.delivery_code || 'RESULT_UNCONFIRMED',
      availableCount: receipt.delivery_available_count ?? 0,
    };
  }

  private async quota(
    userId: string,
    templateId: string,
    client: Prisma.TransactionClient | PrismaService = this.db,
  ): Promise<number> {
    const rows = await client.$queryRaw<
      Array<{ available_count: number; reserved_count: number }>
    >`SELECT available_count,reserved_count FROM wechat_subscription_grants
      WHERE user_id=${userId}::uuid AND template_id=${templateId}`;
    if (!rows.length) return 0;
    return Math.max(0, rows[0].available_count - rows[0].reserved_count);
  }
}
