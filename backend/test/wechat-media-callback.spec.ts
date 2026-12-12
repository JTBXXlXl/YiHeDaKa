import { createCipheriv, createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import { text as textBody } from 'express';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import type { EnvironmentVariables } from '../src/config/environment';
import { WechatMediaCallbackController } from '../src/modules/file/wechat-media-callback.controller';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';

describe('WeChat media callback authentication', () => {
  const token = 'callback-test-token';
  const config = {
    get: (key: string) => ({ WECHAT_CALLBACK_TOKEN: token, WECHAT_APP_ID: 'wx-test' })[key],
  } as ConfigService<EnvironmentVariables, true>;
  const applyResult = jest.fn().mockResolvedValue(true);
  const controller = new WechatMediaCallbackController(config, {
    applyResult,
  } as unknown as WechatMediaReviewService);
  const timestamp = '1790000000';
  const nonce = 'nonce1';
  const signature = createHash('sha1')
    .update([token, timestamp, nonce].sort().join(''))
    .digest('hex');

  beforeEach(() => applyResult.mockClear());

  it('accepts a signed result and passes only trace and decision to the review service', async () => {
    await expect(
      controller.receive(
        { timestamp, nonce, signature },
        {
          MsgType: 'event',
          Event: 'wxa_media_check',
          appid: 'wx-test',
          trace_id: 'trace-123',
          result: { suggest: 'pass' },
        },
      ),
    ).resolves.toBe('success');
    expect(applyResult).toHaveBeenCalledWith('trace-123', 'pass', 'wx-test', 'wx-test');
  });

  it('rejects forged callbacks before touching the database', async () => {
    await expect(
      controller.receive(
        { timestamp, nonce, signature: '0'.repeat(40) },
        {
          MsgType: 'event',
          Event: 'wxa_media_check',
          appid: 'wx-test',
          trace_id: 'trace-123',
          result: { suggest: 'pass' },
        },
      ),
    ).rejects.toThrow('invalid signature');
    expect(applyResult).not.toHaveBeenCalled();
  });

  it('returns a signed verification challenge', () => {
    expect(controller.challenge({ timestamp, nonce, signature, echostr: 'challenge' })).toBe(
      'challenge',
    );
  });

  it('returns the raw challenge over HTTP without the API response envelope', async () => {
    @Module({
      controllers: [WechatMediaCallbackController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: WechatMediaReviewService, useValue: { applyResult } },
        { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
      ],
    })
    class CallbackTestModule {}
    const app = await NestFactory.create(CallbackTestModule, { logger: false });
    try {
      app.setGlobalPrefix('api');
      await app.listen(0, '127.0.0.1');
      const response = await fetch(
        `${await app.getUrl()}/api/v1/wechat/media-review-callback?timestamp=${timestamp}&nonce=${nonce}&signature=${signature}&echostr=challenge`,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('challenge');
    } finally {
      await app.close();
    }
  });

  it('accepts a signed callback sent as text/plain over HTTP', async () => {
    @Module({
      controllers: [WechatMediaCallbackController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: WechatMediaReviewService, useValue: { applyResult } },
        { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
      ],
    })
    class CallbackTestModule {}
    const app = await NestFactory.create(CallbackTestModule, { logger: false });
    try {
      app.use('/api/v1/wechat/media-review-callback', textBody({ type: '*/*', limit: '32kb' }));
      app.setGlobalPrefix('api');
      await app.listen(0, '127.0.0.1');
      const response = await fetch(
        `${await app.getUrl()}/api/v1/wechat/media-review-callback?timestamp=${timestamp}&nonce=${nonce}&signature=${signature}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            MsgType: 'event',
            Event: 'wxa_media_check',
            appid: 'wx-test',
            trace_id: 'text-trace',
            result: { suggest: 'pass' },
          }),
        },
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('success');
      expect(applyResult).toHaveBeenCalledWith('text-trace', 'pass', 'wx-test', 'wx-test');
    } finally {
      await app.close();
    }
  });

  it('decrypts an authenticated encrypted result', async () => {
    const key = Buffer.alloc(32, 7);
    const keyText = key.toString('base64').slice(0, -1);
    const encryptedConfig = {
      get: (name: string) =>
        ({
          WECHAT_CALLBACK_TOKEN: token,
          WECHAT_APP_ID: 'wx-test',
          WECHAT_ENCODING_AES_KEY: keyText,
        })[name],
    } as ConfigService<EnvironmentVariables, true>;
    const encryptedController = new WechatMediaCallbackController(encryptedConfig, {
      applyResult,
    } as unknown as WechatMediaReviewService);
    const body = Buffer.from(
      JSON.stringify({
        MsgType: 'event',
        Event: 'wxa_media_check',
        appid: 'wx-test',
        trace_id: 'encrypted-trace',
        result: { suggest: 'risky' },
      }),
    );
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    const data = Buffer.concat([Buffer.alloc(16), length, body, Buffer.from('wx-test')]);
    const padding = 32 - (data.length % 32);
    const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
    cipher.setAutoPadding(false);
    const encrypted = Buffer.concat([
      cipher.update(Buffer.concat([data, Buffer.alloc(padding, padding)])),
      cipher.final(),
    ]).toString('base64');
    const msgSignature = createHash('sha1')
      .update([token, timestamp, nonce, encrypted].sort().join(''))
      .digest('hex');
    await expect(
      encryptedController.receive(
        { timestamp, nonce, msg_signature: msgSignature },
        { Encrypt: encrypted },
      ),
    ).resolves.toBe('success');
    expect(applyResult).toHaveBeenCalledWith('encrypted-trace', 'risky', 'wx-test', 'wx-test');
  });
});
