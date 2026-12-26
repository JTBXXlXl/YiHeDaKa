import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import {
  SigninProgressBus,
  type SigninProgressSignal,
} from '../src/modules/checkin/signin-progress.bus';

describe('historical unmounted compatibility: M4-BE-07 cross-instance Redis progress signal', () => {
  const values: Record<string, unknown> = {
    REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
    REDIS_PORT: Number(process.env.REDIS_PORT ?? 56380),
    REDIS_PASSWORD: process.env.REDIS_PASSWORD ?? '',
    REDIS_DB: Number(process.env.REDIS_DB ?? 0),
    QUEUE_PREFIX: `signin_progress_${randomUUID().replace(/-/g, '')}`,
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService<
    EnvironmentVariables,
    true
  >;
  const workerBus = new SigninProgressBus(config);
  const apiBus = new SigninProgressBus(config);
  afterAll(() => {
    workerBus.onModuleDestroy();
    apiBus.onModuleDestroy();
  });

  it('delivers a signal from worker connection to a separate API subscriber', async () => {
    const received: SigninProgressSignal[] = [];
    await apiBus.subscribe((signal) => received.push(signal));
    const signal = { eventId: randomUUID(), sessionId: randomUUID() };
    await workerBus.publish(signal);
    const deadline = Date.now() + 3000;
    while (!received.length && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([signal]);
  });
});
