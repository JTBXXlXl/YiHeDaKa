import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { StorageGateway } from './storage.gateway';
import { VideoMetadataProbe } from './video-metadata.probe';

const invalid = () =>
  new AppException(ErrorCode.CONFLICT, '音频容器或时长无效', HttpStatus.CONFLICT);
const sampleRates = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

/** Matroska / WebM element IDs used for trusted duration + track-type checks. */
const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TIMESTAMP_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const TRACK_TYPE_ID = 0x83;
const TRACK_TYPE_VIDEO = 1;
const TRACK_TYPE_AUDIO = 2;
const CLUSTER_ID = 0x1f43b675;
const CLUSTER_TIMESTAMP_ID = 0xe7;
const SIMPLE_BLOCK_ID = 0xa3;

@Injectable()
export class AudioMetadataProbe {
  constructor(
    private readonly storage: StorageGateway,
    private readonly mp4: VideoMetadataProbe,
  ) {}

  async probe(
    objectKey: string,
    sizeBytes: number,
    _originalName?: string,
  ): Promise<{ durationMs: number }> {
    void _originalName; // Legacy call signature only; filenames are never trusted metadata.
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 7 || sizeBytes > 10 * 1024 * 1024)
      throw invalid();
    const extension = objectKey.split('.').pop()?.toLowerCase();
    if (extension === 'm4a') return this.mp4.probe(objectKey, sizeBytes);
    if (extension !== 'mp3' && extension !== 'aac' && extension !== 'webm') throw invalid();
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < sizeBytes; offset += 8 * 1024 * 1024) {
      const chunk = await this.storage.range(
        objectKey,
        offset,
        Math.min(8 * 1024 * 1024, sizeBytes - offset),
      );
      if (chunk.length !== Math.min(8 * 1024 * 1024, sizeBytes - offset)) throw invalid();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, sizeBytes);
    const durationMs =
      extension === 'mp3'
        ? this.mp3Duration(bytes)
        : extension === 'aac'
          ? this.aacDuration(bytes)
          : this.webmDuration(bytes);
    if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 600_000)
      throw invalid();
    return { durationMs };
  }

  private mp3Duration(bytes: Buffer): number {
    let offset = 0;
    if (bytes.toString('ascii', 0, 3) === 'ID3') {
      if (bytes.length < 10 || (bytes[6] | bytes[7] | bytes[8] | bytes[9]) & 0x80) throw invalid();
      offset = 10 + ((bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9]);
      if (bytes[5] & 0x10) offset += 10;
    }
    const end =
      bytes.length >= 128 &&
      bytes.toString('ascii', bytes.length - 128, bytes.length - 125) === 'TAG'
        ? bytes.length - 128
        : bytes.length;
    let samples = 0;
    let rate = 0;
    while (offset + 4 <= end) {
      const h = bytes.readUInt32BE(offset);
      if (h >>> 21 !== 0x7ff || ((h >>> 19) & 3) === 1 || ((h >>> 17) & 3) !== 1) throw invalid();
      const version = (h >>> 19) & 3;
      const bitrateIndex = (h >>> 12) & 15;
      const rateIndex = (h >>> 10) & 3;
      if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) throw invalid();
      const bitrateTable =
        version === 3
          ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
          : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
      const currentRate =
        [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      if (rate && currentRate !== rate) throw invalid();
      rate = currentRate;
      const frameSamples = version === 3 ? 1152 : 576;
      const length =
        Math.floor(((version === 3 ? 144 : 72) * bitrateTable[bitrateIndex] * 1000) / rate) +
        ((h >>> 9) & 1);
      if (length < 4 || offset + length > end) throw invalid();
      offset += length;
      samples += frameSamples;
    }
    if (!samples || offset !== end) throw invalid();
    return Math.round((samples * 1000) / rate);
  }

  private aacDuration(bytes: Buffer): number {
    let offset = 0;
    let microseconds = 0;
    let frames = 0;
    while (offset + 7 <= bytes.length) {
      if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xf6) !== 0xf0) throw invalid();
      const index = (bytes[offset + 2] >>> 2) & 15;
      const rate = sampleRates[index];
      const header = bytes[offset + 1] & 1 ? 7 : 9;
      const length =
        ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >>> 5);
      if (!rate || length < header || offset + length > bytes.length) throw invalid();
      microseconds += Math.round((1024 * 1000000) / rate) * ((bytes[offset + 6] & 3) + 1);
      offset += length;
      frames++;
    }
    if (!frames || offset !== bytes.length) throw invalid();
    return Math.round(microseconds / 1000);
  }

  /**
   * Trusted WebM duration from Segment/Info/Duration (+ TimestampScale), requiring an audio
   * track and rejecting containers that also declare a video track (AUDIO uploads only).
   */
  private webmDuration(bytes: Buffer): number {
    if (bytes.length < 8 || this.readElementId(bytes, 0)?.id !== EBML_ID) throw invalid();
    let offset = 0;
    let durationUnits: number | null = null;
    let timestampScale = 1_000_000;
    let hasAudio = false;
    let hasVideo = false;
    let sawSegment = false;
    let lastBlockEnd: number | null = null;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header) throw invalid();
      const { id, size, headerSize } = header;
      const bodyStart = offset + headerSize;
      if (size < 0) {
        if (id !== SEGMENT_ID) throw invalid();
        sawSegment = true;
        const nested = this.scanWebmMasters(bytes.subarray(bodyStart));
        durationUnits = nested.durationUnits ?? durationUnits;
        timestampScale = nested.timestampScale ?? timestampScale;
        hasAudio ||= nested.hasAudio;
        hasVideo ||= nested.hasVideo;
        lastBlockEnd = nested.lastBlockEnd;
        offset = bytes.length;
        continue;
      }
      if (bodyStart + size > bytes.length) throw invalid();
      const body = bytes.subarray(bodyStart, bodyStart + size);
      if (id === SEGMENT_ID) {
        sawSegment = true;
        const nested = this.scanWebmMasters(body);
        durationUnits = nested.durationUnits ?? durationUnits;
        timestampScale = nested.timestampScale ?? timestampScale;
        hasAudio = hasAudio || nested.hasAudio;
        hasVideo = hasVideo || nested.hasVideo;
        lastBlockEnd = nested.lastBlockEnd;
      } else if (id === INFO_ID) {
        const info = this.readWebmInfo(body);
        durationUnits = info.durationUnits ?? durationUnits;
        timestampScale = info.timestampScale ?? timestampScale;
      } else if (id === TRACKS_ID) {
        const tracks = this.readWebmTracks(body);
        hasAudio = hasAudio || tracks.hasAudio;
        hasVideo = hasVideo || tracks.hasVideo;
      }
      offset = bodyStart + size;
    }
    if (!sawSegment || !hasAudio || hasVideo) throw invalid();
    durationUnits ??= lastBlockEnd;
    if (durationUnits === null) throw invalid();
    if (!Number.isFinite(durationUnits) || durationUnits <= 0 || timestampScale < 1)
      throw invalid();
    const durationMs = Math.round((durationUnits * timestampScale) / 1_000_000);
    if (!Number.isSafeInteger(durationMs) || durationMs < 1) throw invalid();
    return durationMs;
  }

  private scanWebmMasters(bytes: Buffer): {
    durationUnits: number | null;
    timestampScale: number | null;
    hasAudio: boolean;
    hasVideo: boolean;
    lastBlockEnd: number | null;
  } {
    let offset = 0;
    let durationUnits: number | null = null;
    let timestampScale: number | null = null;
    let hasAudio = false;
    let hasVideo = false;
    let lastBlockEnd: number | null = null;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header) throw invalid();
      const { id, size, headerSize } = header;
      const bodyStart = offset + headerSize;
      if (size < 0 && id !== CLUSTER_ID) throw invalid();
      const bodyEnd = size < 0 ? bytes.length : bodyStart + size;
      if (bodyEnd > bytes.length) throw invalid();
      const body = bytes.subarray(bodyStart, bodyEnd);
      if (id === INFO_ID) {
        const info = this.readWebmInfo(body);
        durationUnits = info.durationUnits ?? durationUnits;
        timestampScale = info.timestampScale ?? timestampScale;
      } else if (id === TRACKS_ID) {
        const tracks = this.readWebmTracks(body);
        hasAudio = hasAudio || tracks.hasAudio;
        hasVideo = hasVideo || tracks.hasVideo;
      } else if (id === CLUSTER_ID) {
        lastBlockEnd = Math.max(
          lastBlockEnd ?? 0,
          this.webmClusterEnd(body, timestampScale ?? 1_000_000),
        );
      }
      offset = bodyEnd;
    }
    return { durationUnits, timestampScale, hasAudio, hasVideo, lastBlockEnd };
  }

  private webmClusterEnd(bytes: Buffer, timestampScale: number): number {
    let offset = 0;
    let timestamp = 0;
    let end = 0;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header || header.size < 0) throw invalid();
      const start = offset + header.headerSize;
      const finish = start + header.size;
      if (finish > bytes.length) throw invalid();
      const body = bytes.subarray(start, finish);
      if (header.id === CLUSTER_TIMESTAMP_ID) timestamp = this.readUnsigned(body);
      if (header.id === SIMPLE_BLOCK_ID) {
        const track = this.readVint(body, 0, false);
        if (!track || body.length < track.length + 4) throw invalid();
        const relative = body.readInt16BE(track.length);
        const packet = body.subarray(track.length + 3);
        // Opus TOC gives the packet duration. Only un-laced blocks are accepted here.
        if (body[track.length + 2] & 0x06 || !packet.length) throw invalid();
        const toc = packet[0];
        const config = toc >> 3;
        const frameMs =
          config >= 16
            ? 2.5 * (1 << (config & 3))
            : config >= 12
              ? 10 * (1 << (config & 1))
              : [10, 20, 40, 60][config & 3];
        if ((toc & 3) === 3 && packet.length < 2) throw invalid();
        const count = (toc & 3) === 0 ? 1 : (toc & 3) === 3 ? packet[1] & 0x3f : 2;
        const packetMs = frameMs * count;
        if (!count || packetMs > 120) throw invalid();
        end = Math.max(end, timestamp + relative + (packetMs * 1_000_000) / timestampScale);
      }
      offset = finish;
    }
    if (end <= 0) throw invalid();
    return end;
  }

  private readWebmInfo(bytes: Buffer): {
    durationUnits: number | null;
    timestampScale: number | null;
  } {
    let offset = 0;
    let durationUnits: number | null = null;
    let timestampScale: number | null = null;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header) throw invalid();
      const { id, size, headerSize } = header;
      const bodyStart = offset + headerSize;
      if (size < 0 || bodyStart + size > bytes.length) throw invalid();
      const body = bytes.subarray(bodyStart, bodyStart + size);
      if (id === TIMESTAMP_SCALE_ID) timestampScale = this.readUnsigned(body);
      if (id === DURATION_ID) durationUnits = this.readFloat(body);
      offset = bodyStart + size;
    }
    return { durationUnits, timestampScale };
  }

  private readWebmTracks(bytes: Buffer): { hasAudio: boolean; hasVideo: boolean } {
    let offset = 0;
    let hasAudio = false;
    let hasVideo = false;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header) throw invalid();
      const { id, size, headerSize } = header;
      const bodyStart = offset + headerSize;
      if (size < 0 || bodyStart + size > bytes.length) throw invalid();
      if (id === TRACK_ENTRY_ID) {
        const type = this.readTrackType(bytes.subarray(bodyStart, bodyStart + size));
        if (type === TRACK_TYPE_AUDIO) hasAudio = true;
        if (type === TRACK_TYPE_VIDEO) hasVideo = true;
      }
      offset = bodyStart + size;
    }
    return { hasAudio, hasVideo };
  }

  private readTrackType(bytes: Buffer): number | null {
    let offset = 0;
    while (offset < bytes.length) {
      const header = this.readElementHeader(bytes, offset);
      if (!header) throw invalid();
      const { id, size, headerSize } = header;
      const bodyStart = offset + headerSize;
      if (size < 0 || bodyStart + size > bytes.length) throw invalid();
      if (id === TRACK_TYPE_ID)
        return this.readUnsigned(bytes.subarray(bodyStart, bodyStart + size));
      offset = bodyStart + size;
    }
    return null;
  }

  private readElementHeader(
    bytes: Buffer,
    offset: number,
  ): { id: number; size: number; headerSize: number } | null {
    const idPart = this.readElementId(bytes, offset);
    if (!idPart) return null;
    const sizePart = this.readVint(bytes, offset + idPart.length, true);
    if (!sizePart) return null;
    return {
      id: idPart.id,
      size: sizePart.value,
      headerSize: idPart.length + sizePart.length,
    };
  }

  private readElementId(bytes: Buffer, offset: number): { id: number; length: number } | null {
    const meta = this.readVint(bytes, offset, false);
    if (!meta) return null;
    let id = 0;
    for (let i = 0; i < meta.length; i++) id = (id << 8) | bytes[offset + i];
    return { id, length: meta.length };
  }

  /** EBML VINT; when `asSize` and all data bits are 1, returns size=-1 (unknown). */
  private readVint(
    bytes: Buffer,
    offset: number,
    asSize: boolean,
  ): { value: number; length: number } | null {
    if (offset >= bytes.length) return null;
    const first = bytes[offset];
    let width = 1;
    let mask = 0x80;
    while (width <= 8 && (first & mask) === 0) {
      width += 1;
      mask >>= 1;
    }
    if (width > 8 || offset + width > bytes.length) return null;
    let value = first & (mask - 1);
    let allOnes = value === mask - 1;
    for (let i = 1; i < width; i++) {
      const b = bytes[offset + i];
      if (b !== 0xff) allOnes = false;
      value = value * 256 + b;
    }
    if (asSize && allOnes) value = -1;
    if (!Number.isSafeInteger(value) && value !== -1) return null;
    return { value, length: width };
  }

  private readUnsigned(bytes: Buffer): number {
    if (bytes.length < 1 || bytes.length > 8) throw invalid();
    let value = 0;
    for (const b of bytes) value = value * 256 + b;
    if (!Number.isSafeInteger(value)) throw invalid();
    return value;
  }

  private readFloat(bytes: Buffer): number {
    if (bytes.length === 4) return bytes.readFloatBE(0);
    if (bytes.length === 8) return bytes.readDoubleBE(0);
    throw invalid();
  }
}
