import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/** AES-256-GCM 信封：`v1.<iv>.<tag>.<ciphertext>`（均为 base64url）。密钥身份不写入密文。 */
export const PHONE_CIPHER_VERSION = 'v1';

export class PhoneCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhoneCryptoError';
  }
}

export function decodePhoneEncryptionKey(encoded: string | undefined | null): Buffer | null {
  if (!encoded) return null;
  try {
    const key = Buffer.from(encoded, 'base64');
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

/** 当前钥在前；previous 仅用于解密/查重过渡窗。 */
export function resolvePhoneEncryptionKeys(
  currentEncoded: string | undefined | null,
  previousEncoded?: string | null,
): Buffer[] {
  const keys: Buffer[] = [];
  const current = decodePhoneEncryptionKey(currentEncoded);
  if (current) keys.push(current);
  const previous = decodePhoneEncryptionKey(previousEncoded);
  if (previous && !keys.some((k) => k.equals(previous))) keys.push(previous);
  return keys;
}

export function encryptPhone(plaintext: string, key: Buffer): string {
  if (key.length !== 32) throw new PhoneCryptoError('PHONE_ENCRYPTION_KEY 必须为 32 字节');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [
    PHONE_CIPHER_VERSION,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptPhone(payload: string, keys: Buffer[]): string {
  if (!keys.length) throw new PhoneCryptoError('未配置手机号加密密钥');
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== PHONE_CIPHER_VERSION) {
    throw new PhoneCryptoError('联系电话密文损坏');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  let lastError: unknown;
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch (error) {
      lastError = error;
    }
  }
  throw new PhoneCryptoError(
    lastError instanceof Error ? `联系电话解密失败: ${lastError.message}` : '联系电话解密失败',
  );
}

export function hashPhone(value: string, pepper: string): string {
  if (!pepper) throw new PhoneCryptoError('未配置 PHONE_HASH_PEPPER');
  return createHmac('sha256', pepper).update(value).digest('hex');
}

/** 当前 pepper 优先；previous 用于轮换窗内唯一性冲突探测。 */
export function resolvePhoneHashPeppers(
  current: string | undefined | null,
  previous?: string | null,
): string[] {
  const peppers: string[] = [];
  if (current) peppers.push(current);
  if (previous && previous !== current) peppers.push(previous);
  return peppers;
}

export function phoneHashCandidates(value: string, peppers: string[]): string[] {
  return peppers.map((pepper) => hashPhone(value, pepper));
}
