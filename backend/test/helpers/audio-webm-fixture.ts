/** Minimal EBML/WebM audio fixture with Info.Duration + audio TrackType (no video). */

function vint(value: number): Buffer {
  if (value < 0) throw new Error('vint value must be >= 0');
  if (value <= 0x7e) return Buffer.from([0x80 | value]);
  if (value <= 0x3ffe) return Buffer.from([0x40 | (value >> 8), value & 0xff]);
  if (value <= 0x1ffffe)
    return Buffer.from([0x20 | (value >> 16), (value >> 8) & 0xff, value & 0xff]);
  if (value <= 0xffffffe)
    return Buffer.from([
      0x10 | (value >> 24),
      (value >> 16) & 0xff,
      (value >> 8) & 0xff,
      value & 0xff,
    ]);
  throw new Error('vint too large for fixture');
}

function el(id: number, body: Buffer): Buffer {
  const idBytes =
    id <= 0xff
      ? Buffer.from([id])
      : id <= 0xffff
        ? Buffer.from([(id >> 8) & 0xff, id & 0xff])
        : id <= 0xffffff
          ? Buffer.from([(id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff])
          : Buffer.from([(id >> 24) & 0xff, (id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff]);
  return Buffer.concat([idBytes, vint(body.length), body]);
}

/**
 * Build a tiny WebM with Duration=durationMs (TimestampScale=1e6) and optional video track.
 * Used only in unit/e2e fixtures — not production encoder output.
 */
export function makeTestWebmAudio(
  durationMs: number,
  options?: { withVideo?: boolean; noDuration?: boolean; unknownSegment?: boolean },
): Buffer {
  const scale = Buffer.alloc(4);
  scale.writeUInt32BE(1_000_000, 0);
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(durationMs, 0);
  const info = el(
    0x1549a966,
    Buffer.concat([el(0x2ad7b1, scale), ...(options?.noDuration ? [] : [el(0x4489, duration)])]),
  );
  const audioEntry = el(0xae, el(0x83, Buffer.from([0x02])));
  const entries = options?.withVideo
    ? Buffer.concat([audioEntry, el(0xae, el(0x83, Buffer.from([0x01])))])
    : audioEntry;
  const tracks = el(0x1654ae6b, entries);
  const block = el(0xa3, Buffer.from([0x81, 0x00, 0x00, 0x80, 0x98]));
  const cluster = options?.noDuration
    ? el(0x1f43b675, Buffer.concat([el(0xe7, Buffer.from([0x00])), block]))
    : Buffer.alloc(0);
  const segmentBody = Buffer.concat([info, tracks, cluster]);
  const segment = options?.unknownSegment
    ? Buffer.concat([Buffer.from([0x18, 0x53, 0x80, 0x67, 0xff]), segmentBody])
    : el(0x18538067, segmentBody);
  const docType = el(0x4282, Buffer.from('webm', 'ascii'));
  const ebml = el(0x1a45dfa3, docType);
  return Buffer.concat([ebml, segment]);
}
