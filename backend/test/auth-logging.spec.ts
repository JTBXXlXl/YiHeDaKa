import { Writable } from 'node:stream';
import pino from 'pino';
import { createLoggerOptions } from '../src/common/logging/logger-options';

it('logs an authentication error without recursing into the HTTP request', () => {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString('utf8'));
      done();
    },
  });
  const logger = pino(createLoggerOptions('info').pinoHttp as pino.LoggerOptions, destination);
  const request: { id: string; method: string; url: string; self?: unknown; body?: unknown } = {
    id: 'req_12345678',
    method: 'POST',
    url: '/api/v1/auth/wechat-login?code=secret',
    body: { code: 'secret' },
  };
  request.self = request;
  expect(() =>
    logger.warn({ req: request, errorCode: 'WECHAT_CODE_INVALID' }, 'Bearer secret 13800138000'),
  ).not.toThrow();
  const output = lines.join('');
  expect(output).toContain('WECHAT_CODE_INVALID');
  expect(output).not.toMatch(/code=secret|Bearer secret|13800138000/);
});
