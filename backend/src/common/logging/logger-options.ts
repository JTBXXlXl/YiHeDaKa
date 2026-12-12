import type { Params } from 'nestjs-pino';
import { resolveRequestId } from '../http/request-id';
import type { RequestWithId } from '../http/request-id.middleware';
import { redactSensitiveData, safeRequestPath } from './redaction';

function redactLogArgument(value: unknown): unknown {
  if (value instanceof Error) return redactSensitiveData(value);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return redactSensitiveData(value);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
      key,
      key === 'req' || key === 'res'
        ? nested
        : (redactSensitiveData({ [key]: nested }) as Record<string, unknown>)[key],
    ]),
  );
}

export function createLoggerOptions(level: string): Params {
  return {
    pinoHttp: {
      level,
      genReqId: (request, response) => {
        const requestWithId = request as RequestWithId;
        const requestId =
          requestWithId.requestId ?? resolveRequestId(request.headers['x-request-id']);
        requestWithId.requestId = requestId;
        response.setHeader('x-request-id', requestId);
        return requestId;
      },
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["idempotency-key"]',
          'req.body.code',
          'req.body.token',
          'req.body.accessToken',
          'req.body.refreshToken',
          'req.body.password',
          'req.body.phone',
          'req.body.phoneNumber',
          'res.headers["set-cookie"]',
        ],
        censor: '[REDACTED]',
      },
      formatters: {
        log: (object: Record<string, unknown>) =>
          redactLogArgument(object) as Record<string, unknown>,
      },
      hooks: {
        logMethod(args, method) {
          method.apply(this, args.map(redactLogArgument) as Parameters<typeof method>);
        },
      },
      serializers: {
        req: (value: unknown) => {
          const request = value as { id?: unknown; method?: string; url?: string };
          return {
            id: request.id,
            method: request.method,
            url: safeRequestPath(request.url),
          };
        },
        res: (value: unknown) => {
          const response = value as { statusCode?: number };
          return { statusCode: response.statusCode };
        },
      },
    },
  };
}
