import { AudioMetadataProbe } from '../src/modules/file/audio-metadata.probe';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { VideoMetadataProbe } from '../src/modules/file/video-metadata.probe';
import { makeTestWebmAudio } from './helpers/audio-webm-fixture';
import { makeTestVideo } from './helpers/video-fixture';

const mp3Frame = Buffer.alloc(417);
mp3Frame.set([0xff, 0xfb, 0x90, 0x00]);
const aacFrame = Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x00, 0xff, 0xfc]);

function probe(bytes: Buffer) {
  const storage = {
    range: (_key: string, offset: number, length: number) =>
      Promise.resolve(bytes.subarray(offset, offset + length)),
  } as StorageGateway;
  return new AudioMetadataProbe(storage, new VideoMetadataProbe(storage));
}

describe('M9-BE-02 audio metadata', () => {
  it('derives M4A, MP3, AAC and WebM duration from stored container frames', async () => {
    const m4a = makeTestVideo(3000);
    expect(await probe(m4a).probe('x.m4a', m4a.length)).toEqual({ durationMs: 3000 });
    const mp3 = Buffer.concat(Array.from({ length: 116 }, () => mp3Frame));
    expect((await probe(mp3).probe('x.mp3', mp3.length)).durationMs).toBeGreaterThan(3000);
    const aac = Buffer.concat(Array.from({ length: 130 }, () => aacFrame));
    expect((await probe(aac).probe('x.aac', aac.length)).durationMs).toBeGreaterThan(3000);
    const webm = makeTestWebmAudio(3000);
    expect(await probe(webm).probe('x.webm', webm.length)).toEqual({ durationMs: 3000 });
    const liveWebm = makeTestWebmAudio(20, { noDuration: true, unknownSegment: true });
    expect(await probe(liveWebm).probe('x.webm', liveWebm.length)).toEqual({ durationMs: 20 });
  });

  it('rejects corrupt frames, video-track WebM, and reports overlong container duration', async () => {
    const mp3 = Buffer.concat([mp3Frame, Buffer.from([0xff])]);
    await expect(probe(mp3).probe('x.mp3', mp3.length)).rejects.toMatchObject({ status: 409 });
    const aac = Buffer.concat([aacFrame, Buffer.from([0])]);
    await expect(probe(aac).probe('x.aac', aac.length)).rejects.toMatchObject({ status: 409 });
    const m4a = makeTestVideo(600001);
    await expect(probe(m4a).probe('x.m4a', m4a.length)).resolves.toEqual({ durationMs: 600001 });
    const videoWebm = makeTestWebmAudio(3000, { withVideo: true });
    await expect(probe(videoWebm).probe('x.webm', videoWebm.length)).rejects.toMatchObject({
      status: 409,
    });
    const liveVideoWebm = makeTestWebmAudio(20, {
      withVideo: true,
      noDuration: true,
      unknownSegment: true,
    });
    await expect(probe(liveVideoWebm).probe('x.webm', liveVideoWebm.length)).rejects.toMatchObject({
      status: 409,
    });
  });
});
