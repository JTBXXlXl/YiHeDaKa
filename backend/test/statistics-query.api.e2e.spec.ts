import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import {
  ActivityProgressController,
  StatisticsQueryController,
} from '../src/modules/statistics/statistics-query.controller';
import { StatisticsQueryService } from '../src/modules/statistics/statistics-query.service';

const month = jest.fn().mockResolvedValue({ days: [], summary: {} });
const year = jest.fn().mockResolvedValue({ months: [], summary: {} });
const years = jest.fn().mockResolvedValue({ years: [] });
const progress = jest.fn().mockResolvedValue({ total: 0, items: [] });
@Module({
  controllers: [StatisticsQueryController, ActivityProgressController],
  providers: [{ provide: StatisticsQueryService, useValue: { month, year, years, progress } }],
})
class TestModule {}

describe('M5-BE-04 statistics query API protocol', () => {
  let baseUrl = '';
  let close: () => Promise<void>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          const id = request.header('x-test-user');
          if (!id) return false;
          request.authUser = { id, status: 'ACTIVE' };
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
  it('requires a session and validates calendar, year and progress parameters', async () => {
    expect((await fetch(`${baseUrl}/api/v1/statistics/years`)).status).toBe(403);
    const headers = { 'x-test-user': randomUUID() };
    expect(
      (await fetch(`${baseUrl}/api/v1/statistics/calendar/month?year=2026&month=13`, { headers }))
        .status,
    ).toBe(400);
    expect((await fetch(`${baseUrl}/api/v1/statistics/year?year=0`, { headers })).status).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/activities/${randomUUID()}/progress/days/not-a-date`, {
          headers,
        })
      ).status,
    ).toBe(400);
  });
  it('routes four queries with authenticated actor and normalized pagination', async () => {
    const actor = randomUUID();
    const activityId = randomUUID();
    const headers = { 'x-test-user': actor };
    expect(
      (await fetch(`${baseUrl}/api/v1/statistics/calendar/month?year=2026&month=11`, { headers }))
        .status,
    ).toBe(200);
    expect(month).toHaveBeenCalledWith(actor, expect.objectContaining({ year: 2026, month: 11 }));
    expect((await fetch(`${baseUrl}/api/v1/statistics/year?year=2026`, { headers })).status).toBe(
      200,
    );
    expect(year).toHaveBeenCalledWith(actor, expect.objectContaining({ year: 2026 }));
    expect((await fetch(`${baseUrl}/api/v1/statistics/years`, { headers })).status).toBe(200);
    expect(years).toHaveBeenCalledWith(actor, undefined);
    expect(
      (
        await fetch(
          `${baseUrl}/api/v1/activities/${activityId}/progress/days/2026-11-15?page=2&pageSize=5`,
          { headers },
        )
      ).status,
    ).toBe(200);
    expect(progress).toHaveBeenCalledWith(
      actor,
      activityId,
      '2026-11-15',
      expect.objectContaining({ page: 2, pageSize: 5 }),
    );
  });
});
