import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import { SigninScanRateService } from '../src/modules/checkin/signin-scan-rate.service';

describe('M4-BE-06 Redis scan rate limit', () => {
  const values: Record<string, unknown> = {
    QUEUE_PREFIX: `signin_test_${randomUUID().replace(/-/g, '')}`,
    REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
    REDIS_PORT: Number(process.env.REDIS_PORT ?? 56380),
    REDIS_PASSWORD: process.env.REDIS_PASSWORD ?? '',
    REDIS_DB: Number(process.env.REDIS_DB ?? 0),
  };
  const service = new SigninScanRateService({
    get: (key: string) => values[key],
  } as unknown as ConfigService<EnvironmentVariables, true>);

  afterAll(() => service.onModuleDestroy());

  it('atomically limits user and device across concurrent requests', async () => {
    const user = randomUUID();
    const device = `device-${randomUUID()}`;
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, () => service.assertAllowed(user, '127.0.0.1', device)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(12);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(3);
    await expect(service.assertAllowed(user, '127.0.0.1', device)).rejects.toMatchObject({
      status: 429,
    });
    await expect(
      service.assertAllowed(randomUUID(), '127.0.0.1', `device-${randomUUID()}`),
    ).resolves.toBeUndefined();
  });

  it('fails closed when Redis is unavailable', async () => {
    const unavailable = new SigninScanRateService({
      get: (key: string) => (key === 'REDIS_PORT' ? 1 : values[key]),
    } as unknown as ConfigService<EnvironmentVariables, true>);
    try {
      await expect(
        unavailable.assertAllowed(randomUUID(), '127.0.0.1', undefined),
      ).rejects.toMatchObject({ status: 503 });
    } finally {
      unavailable.onModuleDestroy();
    }
  });
});
