import { ConfigService } from '@nestjs/config';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import type { EnvironmentVariables } from '../src/config/environment';

describe('TXT upload signature', () => {
  const policy = new UploadPolicy({} as ConfigService<EnvironmentVariables, true>);

  it('accepts a UTF-8 prefix ending in the middle of a Chinese character', () => {
    const prefix = Buffer.from('有录音功能：录音创建日志', 'utf8').subarray(0, 16);
    expect(prefix[15]).toBe(0xef);
    expect(policy.verifySignature('txt', prefix)).toBe(true);
  });

  it('rejects invalid UTF-8 and binary data', () => {
    expect(policy.verifySignature('txt', Buffer.from([0x61, 0xff, 0x62]))).toBe(false);
    expect(policy.verifySignature('txt', Buffer.from([0x61, 0x00, 0x62]))).toBe(false);
  });
});
