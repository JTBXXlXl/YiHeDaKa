import { env } from '../config/env';

type LogPayload = Record<string, unknown>;

/** 仅脱敏明确敏感字段；勿用 includes('code')，会误伤 statusCode。 */
function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return (
    normalized === 'authorization' ||
    normalized === 'token' ||
    normalized === 'accesstoken' ||
    normalized === 'refreshtoken' ||
    normalized === 'sessiontoken' ||
    normalized === 'phone' ||
    normalized === 'mobile' ||
    normalized === 'phonenumber' ||
    normalized === 'wxlogincode' ||
    normalized === 'js_code' ||
    normalized === 'jscode'
  );
}

function redactValue(key: string, value: unknown): unknown {
  if (isSensitiveKey(key)) return '[REDACTED]';
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
        childKey,
        redactValue(childKey, childValue),
      ]),
    );
  }
  return value;
}

function redact(payload: LogPayload): LogPayload {
  return Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [key, redactValue(key, value)]),
  );
}

export const logger = {
  debug(message: string, payload: LogPayload = {}): void {
    if (!env.enableDebugLog) return;
    const safe = redact(payload);
    console.log(`[EasyHe] ${message}`, safe);
    try {
      console.log(`[EasyHe] ${message} (json)`, JSON.stringify(safe));
    } catch {
      // circular / Proxy — ignore
    }
  },

  error(message: string, payload: LogPayload = {}): void {
    const safe = redact(payload);
    console.error(`[EasyHe] ${message}`, safe);
    try {
      console.error(`[EasyHe] ${message} (json)`, JSON.stringify(safe));
    } catch {
      // circular / Proxy — ignore
    }
  },
};

