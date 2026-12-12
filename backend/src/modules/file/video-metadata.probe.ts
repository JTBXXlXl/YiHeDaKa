import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { StorageGateway } from './storage.gateway';

const invalid = () =>
  new AppException(ErrorCode.CONFLICT, '视频容器或时长无效', HttpStatus.CONFLICT);

@Injectable()
export class VideoMetadataProbe {
  constructor(private readonly storage: StorageGateway) {}

  async probe(objectKey: string, sizeBytes: number): Promise<{ durationMs: number }> {
    if (sizeBytes < 32 || sizeBytes > 100 * 1024 * 1024) throw invalid();
    const first = await this.storage.range(objectKey, 0, 16);
    if (first.length < 12 || first.toString('ascii', 4, 8) !== 'ftyp') throw invalid();
    let offset = 0;
    for (let boxes = 0; boxes < 128 && offset + 8 <= sizeBytes; boxes++) {
      const header = await this.storage.range(objectKey, offset, 16);
      if (header.length < 8) throw invalid();
      let boxSize = header.readUInt32BE(0);
      let headerSize = 8;
      if (boxSize === 1) {
        if (header.length < 16) throw invalid();
        const large = header.readBigUInt64BE(8);
        if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid();
        boxSize = Number(large);
        headerSize = 16;
      } else if (boxSize === 0) boxSize = sizeBytes - offset;
      if (boxSize < headerSize || offset + boxSize > sizeBytes) throw invalid();
      if (header.toString('ascii', 4, 8) === 'moov') {
        if (boxSize <= headerSize || boxSize > 8 * 1024 * 1024) throw invalid();
        return {
          durationMs: this.movieDuration(
            await this.storage.range(objectKey, offset + headerSize, boxSize - headerSize),
          ),
        };
      }
      offset += boxSize;
    }
    throw invalid();
  }

  private movieDuration(moov: Buffer): number {
    let offset = 0;
    while (offset + 8 <= moov.length) {
      const size = moov.readUInt32BE(offset);
      if (size < 8 || offset + size > moov.length) throw invalid();
      if (moov.toString('ascii', offset + 4, offset + 8) === 'mvhd') {
        const body = moov.subarray(offset + 8, offset + size);
        const version = body[0];
        let timescale: number, duration: bigint;
        if (version === 0 && body.length >= 20) {
          timescale = body.readUInt32BE(12);
          duration = BigInt(body.readUInt32BE(16));
        } else if (version === 1 && body.length >= 32) {
          timescale = body.readUInt32BE(20);
          duration = body.readBigUInt64BE(24);
        } else throw invalid();
        if (timescale < 1 || duration < 1n) throw invalid();
        const milliseconds = Number((duration * 1000n) / BigInt(timescale));
        if (!Number.isSafeInteger(milliseconds) || milliseconds < 1) throw invalid();
        return milliseconds;
      }
      offset += size;
    }
    throw invalid();
  }
}
