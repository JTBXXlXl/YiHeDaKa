import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware } from '../src/common/http/request-id.middleware';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import type { NextFunction, Response } from 'express';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import {
  ActivitySummaryController,
  GroupSummaryController,
  SummaryPresetController,
} from '../src/modules/statistics/summary.controller';
import { SummaryService } from '../src/modules/statistics/summary.service';

const overview = jest.fn().mockResolvedValue({ participantCount: 0 });
const byMember = jest.fn().mockResolvedValue({ items: [], total: 0 });
const byDate = jest.fn().mockResolvedValue({ items: [], total: 0 });
const byActivity = jest.fn().mockResolvedValue({ items: [], total: 0 });
const text = jest.fn().mockResolvedValue({ text: '', omittedCount: 0 });
const savePreset = jest.fn().mockResolvedValue({ id: randomUUID() });
const presets = jest.fn().mockResolvedValue({ items: [] });
@Module({
  controllers: [ActivitySummaryController, GroupSummaryController, SummaryPresetController],
  providers: [
    {
      provide: SummaryService,
      useValue: { overview, byMember, byDate, byActivity, text, savePreset, presets },
    },
  ],
})
class TestModule {}

describe('M5-BE-05 summary API protocol', () => {
  let url = '';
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
    url = await app.getUrl();
    close = () => app.close();
  });
  afterAll(async () => close());
  it('requires auth and rejects invalid dates, pagination, fields and text limit', async () => {
    const id = randomUUID();
    const headers = { 'x-test-user': randomUUID(), 'content-type': 'application/json' };
    expect(
      (
        await fetch(
          `${url}/api/v1/activities/${id}/summaries/overview?from=2026-11-01&to=2026-11-30`,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/api/v1/activities/${id}/summaries/by-member?from=bad&to=2026-11-30`, {
          headers,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `${url}/api/v1/activities/${id}/summaries/by-date?from=2026-11-01&to=2026-11-30&pageSize=100`,
          { headers },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/api/v1/activities/${id}/summaries/text`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ date: '2026-11-15', maxNames: 31 }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/api/v1/summary-presets`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            scopeType: 'ACTIVITY',
            scopeId: id,
            name: 'x',
            dimension: 'MEMBER',
            fields: ['RAW_PHONE'],
          }),
        })
      ).status,
    ).toBe(400);
  });
  it('routes all seven endpoints with actor and parsed query', async () => {
    const actor = randomUUID();
    const id = randomUUID();
    const headers = { 'x-test-user': actor, 'content-type': 'application/json' };
    const q = '?from=2026-11-01&to=2026-11-30&page=2&pageSize=5';
    expect(
      (await fetch(`${url}/api/v1/activities/${id}/summaries/overview${q}`, { headers })).status,
    ).toBe(200);
    expect(
      (await fetch(`${url}/api/v1/activities/${id}/summaries/by-member${q}`, { headers })).status,
    ).toBe(200);
    expect(byMember).toHaveBeenCalledWith(
      actor,
      id,
      expect.objectContaining({ page: 2, pageSize: 5 }),
      expect.anything(),
    );
    expect(
      (await fetch(`${url}/api/v1/activities/${id}/summaries/by-date${q}`, { headers })).status,
    ).toBe(200);
    expect(
      (await fetch(`${url}/api/v1/groups/${id}/summaries/by-activity${q}`, { headers })).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/api/v1/activities/${id}/summaries/text`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ date: '2026-11-15' }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await fetch(`${url}/api/v1/summary-presets`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            scopeType: 'ACTIVITY',
            scopeId: id,
            name: '成员',
            dimension: 'MEMBER',
            fields: ['NICKNAME'],
          }),
        })
      ).status,
    ).toBe(201);
    expect((await fetch(`${url}/api/v1/summary-presets`, { headers })).status).toBe(200);
    expect(presets).toHaveBeenCalledWith(actor, undefined, undefined, 1, 20);
  });
});
