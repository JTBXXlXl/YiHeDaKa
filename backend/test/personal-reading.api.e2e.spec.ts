import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { PersonalReadingController } from '../src/modules/statistics/personal-reading.controller';
import {
  PersonalReadingService,
  readingPeriod,
} from '../src/modules/statistics/personal-reading.service';

const own = jest.fn().mockImplementation((_userId: string, period: string) => {
  const parsed = readingPeriod(period);
  return {
    periodType: parsed.type,
    period,
    metricVersion: 1,
    completedDays: 0,
    leaderboardCompletedDays: 0,
    bookCount: 0,
    recordingCount: 0,
    recordingDurationMs: '0',
  };
});
@Module({
  controllers: [PersonalReadingController],
  providers: [{ provide: PersonalReadingService, useValue: { own } }],
})
class TestModule {}

describe('M10-BE-04 personal reading API access', () => {
  let baseUrl = '',
    close: () => Promise<void>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-test-user');
          if (!id) return false;
          req.authUser = { id, status: 'ACTIVE' };
          return true;
        },
      })
      .compile();
    const app = module.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });
  afterAll(async () => close());
  it('uses authenticated identity only and rejects bad periods', async () => {
    const actor = randomUUID(),
      other = randomUUID();
    const path = `/api/v1/statistics/reading?period=2026-11&userId=${other}`;
    expect((await fetch(`${baseUrl}${path}`)).status).toBe(403);
    const headers = { 'x-test-user': actor };
    expect(
      (await fetch(`${baseUrl}/api/v1/statistics/reading?period=2026-W54`, { headers })).status,
    ).toBe(400);
    expect((await fetch(`${baseUrl}${path}`, { headers })).status).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/v1/statistics/reading?period=2026-11`, { headers })).status,
    ).toBe(200);
    expect(own).toHaveBeenCalledWith(actor, '2026-11');
  });
});
