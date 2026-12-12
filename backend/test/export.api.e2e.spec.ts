import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { ExportController } from '../src/modules/export/export.controller';
import { ExportService } from '../src/modules/export/export.service';

const create = jest.fn().mockResolvedValue({ id: randomUUID(), status: 'PENDING' });
const list = jest.fn().mockResolvedValue({ total: 0, items: [] });
const get = jest.fn().mockResolvedValue({ id: randomUUID(), status: 'PENDING' });
const cancel = jest.fn().mockResolvedValue({ id: randomUUID(), status: 'CANCELLED' });
const download = jest.fn().mockResolvedValue({ url: '/private', expiresAt: new Date() });
@Module({
  controllers: [ExportController],
  providers: [{ provide: ExportService, useValue: { create, list, get, cancel, download } }],
})
class TestModule {}

describe('M5-BE-06 export API protocol', () => {
  let url: string;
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
  it('rejects unauthenticated and invalid requests', async () => {
    expect((await fetch(`${url}/api/v1/export-jobs`)).status).toBe(403);
    const headers = {
      'x-test-user': randomUUID(),
      'content-type': 'application/json',
      'idempotency-key': 'export-test-1',
    };
    expect(
      (
        await fetch(`${url}/api/v1/export-jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            activityId: randomUUID(),
            exportType: 'MEMBER',
            from: 'bad',
            to: '2026-11-16',
            fields: ['NICKNAME'],
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/api/v1/export-jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            activityId: randomUUID(),
            exportType: 'MEMBER',
            from: '2026-11-01',
            to: '2026-11-16',
            fields: ['RAW_PHONE'],
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/api/v1/export-jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            activityId: randomUUID(),
            exportType: 'MEMBER',
            from: '2026-11-01',
            to: '2026-11-16',
            fields: ['NICKNAME'],
            incompleteOnly: 'maybe',
          }),
        })
      ).status,
    ).toBe(400);
    expect((await fetch(`${url}/api/v1/export-jobs?pageSize=100`, { headers })).status).toBe(400);
  });
  it('routes create, list, progress, cancel, and download with actor ID', async () => {
    const actor = randomUUID();
    const id = randomUUID();
    const headers = {
      'x-test-user': actor,
      'content-type': 'application/json',
      'idempotency-key': 'export-test-2',
    };
    expect(
      (
        await fetch(`${url}/api/v1/export-jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            activityId: id,
            exportType: 'MEMBER',
            from: '2026-11-01',
            to: '2026-11-16',
            fields: ['NICKNAME'],
          }),
        })
      ).status,
    ).toBe(201);
    expect(create).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ activityId: id }),
      'export-test-2',
      expect.any(String),
    );
    expect((await fetch(`${url}/api/v1/export-jobs?page=2&pageSize=5`, { headers })).status).toBe(
      200,
    );
    expect(list).toHaveBeenCalledWith(actor, 2, 5);
    expect((await fetch(`${url}/api/v1/export-jobs/${id}`, { headers })).status).toBe(200);
    expect(
      (await fetch(`${url}/api/v1/export-jobs/${id}/cancel`, { method: 'POST', headers })).status,
    ).toBe(200);
    expect((await fetch(`${url}/api/v1/export-jobs/${id}/download-url`, { headers })).status).toBe(
      200,
    );
    expect(download).toHaveBeenCalledWith(actor, id, expect.any(String));
  });
});
