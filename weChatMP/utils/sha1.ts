/** Minimal SHA-1 / HMAC-SHA1 for COS Authorization (no Node crypto in miniprogram). */

function rotl(n: number, s: number): number {
  return (n << s) | (n >>> (32 - s));
}

function toWords(bytes: Uint8Array): number[] {
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  }
  return words;
}

function sha1Bytes(message: Uint8Array): Uint8Array {
  const words = toWords(message);
  const bitLength = message.length * 8;
  words[message.length >> 2] |= 0x80 << (24 - (message.length % 4) * 8);
  words[(((message.length + 8) >> 6) << 4) + 15] = bitLength;

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Array<number>(80);

  for (let i = 0; i < words.length; i += 16) {
    for (let t = 0; t < 16; t += 1) w[t] = words[i + t] | 0;
    for (let t = 16; t < 80; t += 1) w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let t = 0; t < 80; t += 1) {
      const f =
        t < 20
          ? (b & c) | (~b & d)
          : t < 40
            ? b ^ c ^ d
            : t < 60
              ? (b & c) | (b & d) | (c & d)
              : b ^ c ^ d;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const temp = (rotl(a, 5) + f + e + k + w[t]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  const out = new Uint8Array(20);
  [h0, h1, h2, h3, h4].forEach((value, index) => {
    out[index * 4] = (value >>> 24) & 0xff;
    out[index * 4 + 1] = (value >>> 16) & 0xff;
    out[index * 4 + 2] = (value >>> 8) & 0xff;
    out[index * 4 + 3] = value & 0xff;
  });
  return out;
}

function encodeUtf8(text: string): Uint8Array {
  const encoded = unescape(encodeURIComponent(text));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) bytes[i] = encoded.charCodeAt(i);
  return bytes;
}

export function sha1Hex(text: string): string {
  return Array.from(sha1Bytes(encodeUtf8(text)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function hmacSha1Hex(key: string, message: string): string {
  const block = 64;
  let keyBytes = encodeUtf8(key);
  if (keyBytes.length > block) keyBytes = sha1Bytes(keyBytes);
  const oKey = new Uint8Array(block);
  const iKey = new Uint8Array(block);
  for (let i = 0; i < block; i += 1) {
    const value = keyBytes[i] || 0;
    oKey[i] = value ^ 0x5c;
    iKey[i] = value ^ 0x36;
  }
  const inner = new Uint8Array(block + encodeUtf8(message).length);
  inner.set(iKey);
  inner.set(encodeUtf8(message), block);
  const outer = new Uint8Array(block + 20);
  outer.set(oKey);
  outer.set(sha1Bytes(inner), block);
  return Array.from(sha1Bytes(outer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
