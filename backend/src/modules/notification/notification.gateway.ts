import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';

export type NotificationDelivery =
  | { kind: 'SENT' }
  | { kind: 'RETRY'; code: string }
  | { kind: 'FAILED'; code: string }
  | { kind: 'UNKNOWN'; code: string };

export type NotificationMode = 'unavailable' | 'sandbox' | 'live';

/**
 * 一次性订阅模板「签到提醒」关键词：活动名称 / 截止时间 / 签到创建人
 * （tmplId 与小程序 config/env.reminderTemplateId 一致）
 */
export const REMINDER_TEMPLATE_FIELDS = {
  activityName: 'thing1',
  deadline: 'time13',
  creator: 'thing17',
} as const;

const REMINDER_PAGE = 'pages/activity-detail/index';
const DEFAULT_ACTIVITY = '打卡活动';
const DEFAULT_CREATOR = '创建者';
const THING_MAX = 20;

function resolveMode(): NotificationMode {
  const raw = String(process.env.WECHAT_NOTIFICATION_MODE || 'unavailable')
    .trim()
    .toLowerCase();
  if (raw === 'sandbox' || raw === 'live' || raw === 'unavailable') return raw;
  return 'unavailable';
}

function clipChars(value: string, max: number, fallback: string): string {
  const text = value.replace(/\s+/g, ' ').trim() || fallback;
  return [...text].slice(0, max).join('');
}

function formatDeadline(
  businessDate: string,
  dailyEndTime: string | null,
  timezone: string,
): string {
  const end =
    dailyEndTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(dailyEndTime) ? dailyEndTime : '23:59';
  const [y, m, d] = businessDate.split('-').map(Number);
  if (!y || !m || !d) {
    return `${businessDate} ${end}`;
  }
  void timezone;
  return `${y}年${m}月${d}日 ${end}`;
}

function miniProgramState(version: string): 'developer' | 'trial' | 'formal' {
  if (version === 'develop') return 'developer';
  if (version === 'trial') return 'trial';
  return 'formal';
}

/**
 * WeChat subscribe-message adapter.
 * - unavailable (default): fail closed with TEMPLATE_UNAVAILABLE
 * - sandbox: local SENT + append evidence log (not real WeChat delivery)
 * - live: cgi-bin/message/subscribe/send with 一次性订阅「签到提醒」fields
 */
@Injectable()
export class NotificationGateway {
  private readonly logger = new Logger(NotificationGateway.name);
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private pendingToken: Promise<string> | null = null;

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly db: PrismaService,
  ) {}

  async send(input: {
    userId: string;
    activityId: string;
    businessDate: string;
    templateId: string;
    purpose?: string;
  }): Promise<NotificationDelivery> {
    const templateId = String(input.templateId || '').trim();
    const mode = resolveMode();
    if (!templateId || mode === 'unavailable') {
      return { kind: 'FAILED', code: 'TEMPLATE_UNAVAILABLE' };
    }
    if (mode === 'sandbox') {
      this.writeSandboxEvidence({
        at: new Date().toISOString(),
        mode,
        purpose: input.purpose || 'UNKNOWN',
        userId: input.userId,
        activityId: input.activityId,
        businessDate: input.businessDate,
        templateId,
        result: 'SENT',
      });
      return { kind: 'SENT' };
    }
    return this.sendLive(input, templateId);
  }

  /**
   * 诊断用：不依赖真实活动，用固定字段向本人发一条一次性订阅消息。
   */
  async sendProbe(input: {
    userId: string;
    templateId: string;
    nickname?: string | null;
  }): Promise<NotificationDelivery> {
    const templateId = String(input.templateId || '').trim();
    const mode = resolveMode();
    if (!templateId || mode === 'unavailable') {
      return { kind: 'FAILED', code: 'TEMPLATE_UNAVAILABLE' };
    }
    if (mode === 'sandbox') {
      this.writeSandboxEvidence({
        at: new Date().toISOString(),
        mode,
        purpose: 'TEST_SEND',
        userId: input.userId,
        activityId: 'probe',
        businessDate: new Date().toISOString().slice(0, 10),
        templateId,
        result: 'SENT',
      });
      return { kind: 'SENT' };
    }

    const user = await this.db.user.findUnique({
      where: { id: input.userId },
      select: { openid: true },
    });
    const openid = user?.openid?.trim() ?? '';
    if (!openid || openid.startsWith('local_')) {
      return { kind: 'FAILED', code: 'OPENID_UNAVAILABLE' };
    }

    const now = new Date();
    const deadline = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const data = {
      [REMINDER_TEMPLATE_FIELDS.activityName]: {
        value: clipChars('订阅发送测试', THING_MAX, DEFAULT_ACTIVITY),
      },
      [REMINDER_TEMPLATE_FIELDS.deadline]: { value: deadline },
      [REMINDER_TEMPLATE_FIELDS.creator]: {
        value: clipChars(input.nickname || '', THING_MAX, '易合打卡'),
      },
    };

    try {
      const payload = await this.postSubscribe(
        templateId,
        openid,
        'pages/notifications/index',
        data,
      );
      return this.mapWechatResult(payload, templateId, 'probe');
    } catch (error) {
      this.logger.warn({
        event: 'notification_probe_exception',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return { kind: 'UNKNOWN', code: 'GATEWAY_EXCEPTION' };
    }
  }

  private async sendLive(
    input: {
      userId: string;
      activityId: string;
      businessDate: string;
      purpose?: string;
    },
    templateId: string,
  ): Promise<NotificationDelivery> {
    const user = await this.db.user.findUnique({
      where: { id: input.userId },
      select: { openid: true },
    });
    const openid = user?.openid?.trim() ?? '';
    if (!openid || openid.startsWith('local_')) {
      return { kind: 'FAILED', code: 'OPENID_UNAVAILABLE' };
    }

    const activity = await this.db.activity.findUnique({
      where: { id: input.activityId },
      select: {
        title: true,
        timezone: true,
        rule: { select: { dailyEndTime: true } },
        owner: { select: { nickname: true } },
      },
    });
    if (!activity) {
      return { kind: 'FAILED', code: 'ACTIVITY_NOT_FOUND' };
    }

    const page = `${REMINDER_PAGE}?id=${encodeURIComponent(input.activityId)}`;
    const data = {
      [REMINDER_TEMPLATE_FIELDS.activityName]: {
        value: clipChars(activity.title, THING_MAX, DEFAULT_ACTIVITY),
      },
      [REMINDER_TEMPLATE_FIELDS.deadline]: {
        value: formatDeadline(
          input.businessDate,
          activity.rule?.dailyEndTime ?? null,
          activity.timezone || 'Asia/Shanghai',
        ),
      },
      [REMINDER_TEMPLATE_FIELDS.creator]: {
        value: clipChars(activity.owner?.nickname ?? '', THING_MAX, DEFAULT_CREATOR),
      },
    };

    try {
      const payload = await this.postSubscribe(templateId, openid, page, data);
      return this.mapWechatResult(payload, templateId, input.activityId);
    } catch (error) {
      this.logger.warn({
        event: 'notification_live_exception',
        activityId: input.activityId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return { kind: 'UNKNOWN', code: 'GATEWAY_EXCEPTION' };
    }
  }

  private mapWechatResult(
    payload: Record<string, unknown>,
    templateId: string,
    activityId: string,
  ): NotificationDelivery {
    // A missing/mistyped code is an unknown outcome, never evidence of delivery.
    if (
      !Object.prototype.hasOwnProperty.call(payload, 'errcode') ||
      typeof payload.errcode !== 'number' ||
      !Number.isSafeInteger(payload.errcode)
    ) {
      return { kind: 'UNKNOWN', code: 'WECHAT_RESPONSE_INVALID' };
    }
    const errcode = payload.errcode;
    if (errcode === 0) return { kind: 'SENT' };

    // 用户拒收 / 无授权次数 / 模板或参数错误 → 明确失败，释放预占
    if ([43101, 43107, 47003, 40037, 40003].includes(errcode)) {
      this.logger.warn({
        event: 'notification_live_failed',
        errcode,
        templateId,
        activityId,
      });
      return { kind: 'FAILED', code: `WECHAT_${errcode}` };
    }
    // 限流 / 系统繁忙 → 可重试
    if ([45009, 45011, -1].includes(errcode)) {
      return { kind: 'RETRY', code: `WECHAT_${errcode}` };
    }
    this.logger.warn({
      event: 'notification_live_unknown',
      errcode,
      templateId,
      activityId,
    });
    return { kind: 'UNKNOWN', code: `WECHAT_${errcode}` };
  }

  private async parseJson(response: Response): Promise<Record<string, unknown>> {
    const raw = await response.text();
    if (raw.length > 16_384) throw new Error('WECHAT_RESPONSE_TOO_LARGE');
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('WECHAT_RESPONSE_INVALID');
    }
    return value as Record<string, unknown>;
  }

  private async fetchToken(): Promise<string> {
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) throw new Error('WECHAT_CREDENTIALS_MISSING');
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appid);
    url.searchParams.set('secret', secret);
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('WECHAT_TOKEN_HTTP');
    const data = await this.parseJson(response);
    if (
      typeof data.access_token !== 'string' ||
      data.access_token.length < 8 ||
      typeof data.expires_in !== 'number'
    ) {
      throw new Error('WECHAT_TOKEN_INVALID');
    }
    this.token = data.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(60, data.expires_in - 120) * 1000;
    return this.token;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.tokenExpiresAt > Date.now()) return this.token;
    if (!this.pendingToken) {
      this.pendingToken = this.fetchToken().finally(() => {
        this.pendingToken = null;
      });
    }
    return this.pendingToken;
  }

  private async postSubscribe(
    templateId: string,
    openid: string,
    page: string,
    data: Record<string, { value: string }>,
    retry = true,
  ): Promise<Record<string, unknown>> {
    const token = await this.accessToken();
    const url = new URL('https://api.weixin.qq.com/cgi-bin/message/subscribe/send');
    url.searchParams.set('access_token', token);
    const envVersion = this.config.get('WECHAT_SHARE_ENV_VERSION', { infer: true });
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        touser: openid,
        template_id: templateId,
        page,
        miniprogram_state: miniProgramState(envVersion),
        lang: 'zh_CN',
        data,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('WECHAT_SEND_HTTP');
    const payload = await this.parseJson(response);
    const code = payload.errcode;
    if ((code === 40001 || code === 42001) && retry) {
      this.token = null;
      this.tokenExpiresAt = 0;
      return this.postSubscribe(templateId, openid, page, data, false);
    }
    return payload;
  }

  private writeSandboxEvidence(row: Record<string, string>) {
    try {
      const configured = String(process.env.WECHAT_NOTIFICATION_SANDBOX_LOG || '').trim();
      const file =
        configured || join(process.cwd(), 'storage', 'notification-sandbox', 'deliveries.ndjson');
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8');
      this.logger.log({ event: 'notification_sandbox_sent', ...row, evidenceFile: file });
    } catch (error) {
      this.logger.warn({
        event: 'notification_sandbox_evidence_failed',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }
}
