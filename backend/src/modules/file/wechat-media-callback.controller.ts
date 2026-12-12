import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Post, Query, SetMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { miniProgramApiPath } from '../../common/http/api-paths';
import { WechatMediaReviewService } from './wechat-media-review.service';

type QueryValues = Record<string, string | undefined>;
type Message = Record<string, unknown>;

function field(xml: string, name: string): string | undefined {
  const match = xml.match(
    new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([^<]*?)(?:\\]\\]>)?<\\/${name}>`, 'i'),
  );
  return match?.[1];
}

function parseMessage(raw: unknown): Message {
  if (typeof raw === 'string') {
    if (raw.length > 32768) throw new Error('message too large');
    try {
      return JSON.parse(raw) as Message;
    } catch {
      return {
        ...Object.fromEntries(
          ['Encrypt', 'MsgType', 'Event', 'appid', 'trace_id'].map((key) => [key, field(raw, key)]),
        ),
        result: { suggest: field(raw, 'suggest') },
      };
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid message');
  return raw as Message;
}

@Controller(miniProgramApiPath('wechat/media-review-callback'))
@SetMetadata('rawWechatCallbackResponse', true)
export class WechatMediaCallbackController {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly reviews: WechatMediaReviewService,
  ) {}

  private signature(parts: string[], supplied: string | undefined): boolean {
    const token = this.config.get('WECHAT_CALLBACK_TOKEN', { infer: true });
    if (!token || !supplied || !/^[a-f0-9]{40}$/i.test(supplied)) return false;
    const expected = createHash('sha1')
      .update([token, ...parts].sort().join(''))
      .digest('hex');
    return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
  }

  private decrypt(encrypted: string): string {
    const keyText = this.config.get('WECHAT_ENCODING_AES_KEY', { infer: true });
    if (!/^[A-Za-z0-9+/]{43}$/.test(keyText)) throw new Error('callback key unavailable');
    const key = Buffer.from(`${keyText}=`, 'base64');
    if (key.length !== 32) throw new Error('callback key unavailable');
    const decipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16));
    decipher.setAutoPadding(false);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64')),
      decipher.final(),
    ]);
    const pad = plain[plain.length - 1];
    if (!pad || pad > 32) throw new Error('invalid padding');
    const message = plain.subarray(0, plain.length - pad);
    const length = message.readUInt32BE(16);
    if (length < 2 || length > 32768 || 20 + length > message.length)
      throw new Error('invalid payload');
    const appid = message.subarray(20 + length).toString('utf8');
    if (appid !== this.config.get('WECHAT_APP_ID', { infer: true }))
      throw new Error('invalid appid');
    return message.subarray(20, 20 + length).toString('utf8');
  }

  @Get()
  challenge(@Query() query: QueryValues): string {
    const timestamp = query.timestamp ?? '';
    const nonce = query.nonce ?? '';
    if (!/^\d{1,12}$/.test(timestamp) || !/^[A-Za-z0-9]{1,64}$/.test(nonce))
      throw new Error('invalid challenge');
    const echo = query.echostr ?? '';
    if (query.msg_signature) {
      if (!this.signature([timestamp, nonce, echo], query.msg_signature))
        throw new Error('invalid signature');
      return this.decrypt(echo);
    }
    if (!this.signature([timestamp, nonce], query.signature)) throw new Error('invalid signature');
    return echo;
  }

  @Post()
  @HttpCode(200)
  async receive(@Query() query: QueryValues, @Body() raw: unknown): Promise<string> {
    const timestamp = query.timestamp ?? '';
    const nonce = query.nonce ?? '';
    if (!/^\d{1,12}$/.test(timestamp) || !/^[A-Za-z0-9]{1,64}$/.test(nonce))
      throw new Error('invalid callback');
    const envelope = parseMessage(raw);
    const encrypted = envelope.Encrypt;
    let data: Message;
    if (typeof encrypted === 'string') {
      if (!this.signature([timestamp, nonce, encrypted], query.msg_signature))
        throw new Error('invalid signature');
      data = parseMessage(this.decrypt(encrypted));
    } else {
      if (!this.signature([timestamp, nonce], query.signature))
        throw new Error('invalid signature');
      data = envelope;
    }
    if (data.MsgType !== 'event' || data.Event !== 'wxa_media_check') return 'success';
    const result = data.result;
    const suggest =
      result && typeof result === 'object' && !Array.isArray(result)
        ? (result as Message).suggest
        : undefined;
    if (
      typeof data.trace_id !== 'string' ||
      typeof suggest !== 'string' ||
      typeof data.appid !== 'string'
    )
      throw new Error('invalid review result');
    const found = await this.reviews.applyResult(
      data.trace_id,
      suggest,
      data.appid,
      this.config.get('WECHAT_APP_ID', { infer: true }),
    );
    if (!found) throw new Error('unknown trace'); // Let WeChat retry a callback that beat trace persistence.
    return 'success';
  }
}
