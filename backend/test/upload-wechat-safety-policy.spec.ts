import { ConfigService } from '@nestjs/config';
import { UploadCategory } from '@prisma/client';
import { EnvironmentVariables } from '../src/config/environment';
import { UploadPolicy } from '../src/modules/file/upload.policy';

describe('live WeChat media upload policy', () => {
  const policy = new UploadPolicy({
    get: (key: string) => (key === 'WECHAT_CONTENT_SAFETY_MODE' ? 'live' : 20),
  } as ConfigService<EnvironmentVariables, true>);
  const base = { batchId: '11111111-1111-4111-8111-111111111111', sizeBytes: 1024 };

  it.each([
    [UploadCategory.VIDEO, 'clip.mp4', 'video/mp4'],
    [UploadCategory.DOCUMENT, 'notes.pdf', 'application/pdf'],
  ])('allows %s upload without WeChat media review', (category, originalName, mimeType) => {
    expect(policy.validate({ ...base, category, originalName, mimeType })).toMatchObject({
      mimeType,
    });
  });

  it('rejects an image above the WeChat review limit', () => {
    expect(() =>
      policy.validate({
        ...base,
        category: UploadCategory.IMAGE,
        originalName: 'photo.png',
        mimeType: 'image/png',
        sizeBytes: 10 * 1024 * 1024 + 1,
      }),
    ).toThrow(/\u8be5\u6587\u4ef6\u6682\u4e0d\u652f\u6301\u5b89\u5168\u5ba1\u6838|\u6682\u4e0d\u652f\u6301\u5b89\u5168\u5ba1\u6838|unsupported|\u65e0\u6cd5\u4e0a\u4f20/);
  });

  it('rejects an audio above the WeChat review limit', () => {
    expect(() =>
      policy.validate({
        ...base,
        category: UploadCategory.AUDIO,
        originalName: 'clip.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 10 * 1024 * 1024 + 1,
      }),
    ).toThrow();
  });

  it('allows an image within the review limit', () => {
    expect(
      policy.validate({
        ...base,
        category: UploadCategory.IMAGE,
        originalName: 'photo.png',
        mimeType: 'image/png',
      }),
    ).toMatchObject({ extension: 'png', mimeType: 'image/png' });
  });

  it('allows an audio within the review limit', () => {
    expect(
      policy.validate({
        ...base,
        category: UploadCategory.AUDIO,
        originalName: 'clip.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 10 * 1024 * 1024,
      }),
    ).toMatchObject({ extension: 'm4a', mimeType: 'audio/mp4' });
  });
});
