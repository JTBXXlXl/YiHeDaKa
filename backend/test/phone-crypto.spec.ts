import { randomBytes } from 'node:crypto';
import {
  decryptPhone,
  encryptPhone,
  hashPhone,
  phoneHashCandidates,
  resolvePhoneEncryptionKeys,
  resolvePhoneHashPeppers,
} from '../src/common/crypto/phone-crypto';

describe('phone-crypto (M8-BE-02 key rotation)', () => {
  const oldKey = randomBytes(32);
  const newKey = randomBytes(32);
  const plaintext = '+8613800138000';

  it('encrypts with current key and decrypts with dual-key window', () => {
    const underOld = encryptPhone(plaintext, oldKey);
    const keys = resolvePhoneEncryptionKeys(
      newKey.toString('base64'),
      oldKey.toString('base64'),
    );
    expect(keys).toHaveLength(2);
    expect(decryptPhone(underOld, keys)).toBe(plaintext);

    const underNew = encryptPhone(plaintext, keys[0]);
    expect(decryptPhone(underNew, [keys[0]])).toBe(plaintext);
    expect(() => decryptPhone(underOld, [keys[0]])).toThrow(/解密失败/);
  });

  it('rejects truncated ciphertext', () => {
    expect(() => decryptPhone('v1.bad', [oldKey])).toThrow(/损坏/);
  });

  it('hash candidates include previous pepper during rotation', () => {
    const current = 'c'.repeat(32);
    const previous = 'p'.repeat(32);
    const peppers = resolvePhoneHashPeppers(current, previous);
    const hashes = phoneHashCandidates(plaintext, peppers);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashPhone(plaintext, current));
    expect(hashes[1]).toBe(hashPhone(plaintext, previous));
    expect(hashes[0]).not.toBe(hashes[1]);
  });
});
