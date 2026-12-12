import { ConfigService } from '@nestjs/config';
import { UploadCategory } from '@prisma/client';
import { EnvironmentVariables } from '../src/config/environment';
import { UploadPolicy } from '../src/modules/file/upload.policy';

describe('AUDIO WebM upload policy', () => {
  const policy = new UploadPolicy({
    get: (key: string) => ({ UPLOAD_MAX_AUDIO_MB: 10, UPLOAD_MAX_FILE_MB: 50 }[key] ?? 10),
  } as unknown as ConfigService<EnvironmentVariables, true>);

  it('accepts .webm with audio/webm and strips codecs parameters', () => {
    expect(
      policy.validate({
        category: UploadCategory.AUDIO,
        originalName: 'rec.webm',
        mimeType: 'audio/webm;codecs=opus',
        sizeBytes: 1024,
        batchId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toEqual({ extension: 'webm', mimeType: 'audio/webm' });
    expect(policy.verifySignature('webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
  });

  it('rejects video/webm and mismatched extension pairs', () => {
    const expectBad = (input: {
      originalName: string;
      mimeType: string;
    }) => {
      let thrown: unknown;
      try {
        policy.validate({
          category: UploadCategory.AUDIO,
          sizeBytes: 1024,
          batchId: '11111111-1111-4111-8111-111111111111',
          ...input,
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({ status: 400 });
    };
    expectBad({ originalName: 'rec.webm', mimeType: 'video/webm' });
    expectBad({ originalName: 'rec.m4a', mimeType: 'audio/webm' });
  });
});
