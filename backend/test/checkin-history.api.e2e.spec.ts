import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { CheckinHistoryController } from '../src/modules/checkin/checkin-history.controller';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';

const days = jest.fn().mockResolvedValue({ items: [], page: 1, pageSize: 20, hasMore: false });
const day = jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
const detail = jest.fn().mockResolvedValue({ id: randomUUID() });
const versions = jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
const version = jest.fn().mockResolvedValue({ id: randomUUID(), versionNo: 1 });

@Module({
  controllers: [CheckinHistoryController],
  providers: [
    { provide: CheckinHistoryService, useValue: { days, day, detail, versions, version } },
  ],
})
class TestModule {}

describe('M4-BE-04 history API protocol', () => {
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
    const middleware = new RequestIdMiddleware();
    app.use((request: RequestWithId, response: Response, next: NextFunction) =>
      middleware.use(request, response, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });
  afterAll(async () => close());

  it('requires auth and validates date, pagination and version number', async () => {
    expect((await fetch(`${baseUrl}/api/v1/checkins/history/days`)).status).toBe(403);
    const headers = { 'x-test-user': randomUUID() };
    expect(
      (await fetch(`${baseUrl}/api/v1/checkins/history/days?scope=ALL`, { headers })).status,
    ).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/v1/checkins/history/days/invalid`, { headers })).status,
    ).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/v1/checkins/${randomUUID()}/versions/0`, { headers })).status,
    ).toBe(400);
  });

  it('routes day and version queries with the authenticated actor', async () => {
    const actor = randomUUID();
    const id = randomUUID();
    const headers = { 'x-test-user': actor };
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkins/history/days/2026-11-16?page=2&pageSize=1`, {
          headers,
        })
      ).status,
    ).toBe(200);
    expect(day).toHaveBeenCalledWith(
      actor,
      '2026-11-16',
      expect.objectContaining({ page: 2, pageSize: 1 }),
    );
    expect((await fetch(`${baseUrl}/api/v1/checkins/${id}/versions/1`, { headers })).status).toBe(
      200,
    );
    expect(version).toHaveBeenCalledWith(actor, id, 1);
    expect((await fetch(`${baseUrl}/api/v1/checkins/${id}`, { headers })).status).toBe(200);
    expect(detail).toHaveBeenCalledWith(actor, id);
  });
});
