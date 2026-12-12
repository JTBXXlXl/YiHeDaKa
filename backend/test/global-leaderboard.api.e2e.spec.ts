import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { GlobalLeaderboardController } from '../src/modules/statistics/global-leaderboard.controller';
import { GlobalLeaderboardService } from '../src/modules/statistics/global-leaderboard.service';

const participation = jest.fn().mockResolvedValue({ enabled: false });
const setParticipation = jest.fn().mockResolvedValue({ enabled: true });
const list = jest.fn().mockResolvedValue({ scope: 'GLOBAL', items: [], total: 0 });
@Module({
  controllers: [GlobalLeaderboardController],
  providers: [
    { provide: GlobalLeaderboardService, useValue: { participation, setParticipation, list } },
  ],
})
class TestModule {}

describe('M10-BE-04 global leaderboard API protocol', () => {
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
          req.requestId = 'test-request-id';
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

  it('rejects anonymous and invalid metric, period, pagination and participation bodies', async () => {
    const path = '/api/v1/leaderboards/global?metric=BOOK_COUNT&period=2026-11';
    expect((await fetch(`${baseUrl}${path}`)).status).toBe(403);
    const headers = { 'x-test-user': randomUUID() };
    for (const suffix of [
      'metric=UNKNOWN&period=2026-11',
      'metric=BOOK_COUNT&period=bad',
      'metric=BOOK_COUNT&period=2026-11&pageSize=101',
    ])
      expect(
        (await fetch(`${baseUrl}/api/v1/leaderboards/global?${suffix}`, { headers })).status,
      ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/leaderboards/global/participation`, {
          method: 'PUT',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: 'true' }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `${baseUrl}/api/v1/leaderboards/global?metric=BOOK_COUNT&period=2026-11&userId=${randomUUID()}`,
          { headers },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/leaderboards/global/participation`, {
          method: 'PUT',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: true, userId: randomUUID() }),
        })
      ).status,
    ).toBe(400);
  });

  it('uses the authenticated actor for participation and serves public minimal page', async () => {
    const actor = randomUUID(),
      headers = { 'x-test-user': actor };
    expect(
      (await fetch(`${baseUrl}/api/v1/leaderboards/global/participation`, { headers })).status,
    ).toBe(200);
    expect(participation).toHaveBeenCalledWith(actor);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/leaderboards/global/participation`, {
          method: 'PUT',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: true }),
        })
      ).status,
    ).toBe(200);
    expect(setParticipation).toHaveBeenCalledWith(actor, true, 'test-request-id');
    const response = await fetch(
      `${baseUrl}/api/v1/leaderboards/global?metric=BOOK_COUNT&period=2026-11`,
      { headers },
    );
    expect(response.status).toBe(200);
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ metric: 'BOOK_COUNT', period: '2026-11' }),
    );
  });
});
