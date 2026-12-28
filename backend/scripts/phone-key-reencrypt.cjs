/**
 * M8-BE-02 手机号密钥轮换：用当前钥重加密绑定/工单密文，并可选重哈希。
 *
 * 前置：
 * - PHONE_ENCRYPTION_KEY = 新钥
 * - PHONE_ENCRYPTION_KEY_PREVIOUS = 旧钥（若库中仍有旧密文）
 * - 可选 PHONE_HASH_PEPPER / PHONE_HASH_PEPPER_PREVIOUS 同步重哈希
 *
 * 用法：
 *   node scripts/phone-key-reencrypt.cjs           # 实写
 *   node scripts/phone-key-reencrypt.cjs --dry-run # 只统计
 *
 * 禁止把明文或密钥写入日志/报告。
 */
require('dotenv/config');
const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto');
const { writeFileSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { PrismaClient } = require('@prisma/client');

const root = resolve(__dirname, '..');
const reportPath = join(root, 'docs', 'archive', 'reports', 'm8-be-02-reencrypt-latest.json');
const dryRun = process.argv.includes('--dry-run');

function decodeKey(encoded) {
  if (!encoded) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length === 32 ? key : null;
}

function decrypt(payload, keys) {
  const parts = String(payload || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('bad ciphertext');
  const [, ivB64, tagB64, dataB64] = parts;
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      /* try next */
    }
  }
  throw new Error('decrypt failed with all keys');
}

function encrypt(plaintext, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

function hashPhone(value, pepper) {
  return createHmac('sha256', pepper).update(value).digest('hex');
}

async function main() {
  const currentKey = decodeKey(process.env.PHONE_ENCRYPTION_KEY);
  const previousKey = decodeKey(process.env.PHONE_ENCRYPTION_KEY_PREVIOUS);
  if (!currentKey) {
    console.error('PHONE_ENCRYPTION_KEY missing or not 32-byte base64');
    process.exit(1);
  }
  const keys = [currentKey];
  if (previousKey && !previousKey.equals(currentKey)) keys.push(previousKey);

  const currentPepper = process.env.PHONE_HASH_PEPPER || '';
  const previousPepper = process.env.PHONE_HASH_PEPPER_PREVIOUS || '';
  const rehash = Boolean(currentPepper);

  const prisma = new PrismaClient();
  const stats = {
    task: 'M8-BE-02-phone-reencrypt',
    dryRun,
    startedAt: new Date().toISOString(),
    bindings: { scanned: 0, rewritten: 0, skipped: 0, failed: 0 },
    tickets: { scanned: 0, rewritten: 0, skipped: 0, failed: 0 },
  };

  try {
    const bindings = await prisma.userPhoneBinding.findMany({
      select: { id: true, phoneCiphertext: true, phoneHash: true },
    });
    for (const row of bindings) {
      stats.bindings.scanned += 1;
      try {
        const plain = decrypt(row.phoneCiphertext, keys);
        const nextCipher = encrypt(plain, currentKey);
        const nextHash = rehash ? hashPhone(plain, currentPepper) : row.phoneHash;
        const cipherChanged = nextCipher !== row.phoneCiphertext;
        const hashChanged = nextHash !== row.phoneHash;
        if (!cipherChanged && !hashChanged) {
          stats.bindings.skipped += 1;
          continue;
        }
        // 用新钥再解密自检（不打印明文）
        decrypt(nextCipher, [currentKey]);
        if (!dryRun) {
          await prisma.userPhoneBinding.update({
            where: { id: row.id },
            data: { phoneCiphertext: nextCipher, phoneHash: nextHash },
          });
        }
        stats.bindings.rewritten += 1;
      } catch {
        stats.bindings.failed += 1;
      }
    }

    const tickets = await prisma.feedbackTicket.findMany({
      where: { contactPhoneCiphertext: { not: null } },
      select: { id: true, contactPhoneCiphertext: true },
    });
    for (const row of tickets) {
      stats.tickets.scanned += 1;
      try {
        const plain = decrypt(row.contactPhoneCiphertext, keys);
        const nextCipher = encrypt(plain, currentKey);
        if (nextCipher === row.contactPhoneCiphertext) {
          stats.tickets.skipped += 1;
          continue;
        }
        decrypt(nextCipher, [currentKey]);
        if (!dryRun) {
          await prisma.feedbackTicket.update({
            where: { id: row.id },
            data: { contactPhoneCiphertext: nextCipher },
          });
        }
        stats.tickets.rewritten += 1;
      } catch {
        stats.tickets.failed += 1;
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  stats.finishedAt = new Date().toISOString();
  stats.ok = stats.bindings.failed === 0 && stats.tickets.failed === 0;
  stats.note = previousPepper
    ? 'PHONE_HASH_PEPPER_PREVIOUS set; clear after verify'
    : 'clear PHONE_*_PREVIOUS after verify';
  stats.hasPreviousKey = Boolean(previousKey);
  stats.rehashEnabled = rehash;

  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');
  console.log(
    `bindings scanned=${stats.bindings.scanned} rewritten=${stats.bindings.rewritten} skipped=${stats.bindings.skipped} failed=${stats.bindings.failed}`,
  );
  console.log(
    `tickets scanned=${stats.tickets.scanned} rewritten=${stats.tickets.rewritten} skipped=${stats.tickets.skipped} failed=${stats.tickets.failed}`,
  );
  console.log(`wrote ${reportPath}`);
  if (!stats.ok) {
    console.error('PHONE_REENCRYPT_FAIL');
    process.exit(1);
  }
  console.log(dryRun ? 'PHONE_REENCRYPT_DRY_RUN_OK' : 'PHONE_REENCRYPT_OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
