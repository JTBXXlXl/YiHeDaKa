import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { makeTestVideo } from './helpers/video-fixture';

describe('M3-BE-04 video metadata', () => {
  it('reads duration from MP4 movie header rather than client input', async () => {
    const bytes = makeTestVideo(300_000);
    const storage = {
      range: (_key: string, offset: number, length: number) =>
        Promise.resolve(bytes.subarray(offset, offset + length)),
    } as StorageGateway;
    expect(await new VideoMetadataProbe(storage).probe('key', bytes.length)).toEqual({
      durationMs: 300_000,
    });
  });

  it('rejects missing movie header and zero timescale', async () => {
    const bytes = makeTestVideo(300_000);
    bytes.writeUInt32BE(0, 44);
    const storage = {
      range: (_key: string, offset: number, length: number) =>
        Promise.resolve(bytes.subarray(offset, offset + length)),
    } as StorageGateway;
    await expect(new VideoMetadataProbe(storage).probe('key', bytes.length)).rejects.toMatchObject({
      status: 409,
    });
  });
});
