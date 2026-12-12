const SENSITIVE_KEY_PATTERN =
  /(?:authorization|cookie|token|secret|password|phone|signedurl|urllink|assetpath|scene|signature|credential|ciphertext|contenttext|latitude|longitude|address|stack|idempotency.?key|(?:wx|wechat|login|auth|sms|verification|verify)code)/i;
const SENSITIVE_EXACT_KEYS = new Set([
  'code',
  'wxcode',
  'content',
  'body',
  'description',
  'accesskeyid',
  'oss_access_key_id',
]);

const PHONE_PATTERN = /(?<!\d)(1\d{2})\d{4}(\d{4})(?!\d)/g;
const BEARER_PATTERN = /\bBearer\s+[^\s"']+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const URL_QUERY_PATTERN = /(https?:\/\/[^\s?#]+)[?#][^\s]+/gi;
const SECRET_ASSIGNMENT_PATTERN =
  /\b(code|token|access_token|refresh_token|authorization|password|secret|signature|sign)=([^\s&#"']+)/gi;

export function safeRequestPath(url: string | undefined): string {
  return ((url ?? '/').split(/[?#]/, 1)[0] || '/').replace(
    /(\/api\/v1\/invites\/assets\/)[A-Za-z0-9_-]{32}(?=\/|$)/g,
    '$1[REDACTED]',
  );
}

function redactString(value: string): string {
  return value
    .replace(PHONE_PATTERN, '$1****$2')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED]')
    .replace(URL_QUERY_PATTERN, '$1?[REDACTED]')
    .replace(SECRET_ASSIGNMENT_PATTERN, '$1=[REDACTED]');
}

export function redactSensitiveData(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactString(value);
  }

  if (Array.isArray(value)) {
    return value.map(redactSensitiveData);
  }

  if (value instanceof Error) {
    return { name: value.name };
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_EXACT_KEYS.has(key.toLowerCase())
          ? '[REDACTED]'
          : (key.toLowerCase().includes('url') || key.toLowerCase() === 'path') &&
              typeof nested === 'string'
            ? safeRequestPath(nested)
            : redactSensitiveData(nested),
      ]),
    );
  }

  return value;
}
