import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { CheckinController } from '../src/modules/checkin/checkin.controller';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';

const create = jest.fn().mockImplementation((body: { activityId: string }) =>
  Promise.resolve({
    id: randomUUID(),
    versionId: randomUUID(),
    targetDate: '2026-11-16',
    submittedAt: new Date(),
    status: 'VALID',
    activityId: body.activityId,
  }),
);
const edit = jest.fn().mockResolvedValue({ operation: 'EDIT', status: 'VALID' });
const changeStatus = jest.fn().mockResolvedValue({ operation: 'DELETE', status: 'DELETED' });
@Module({
  controllers: [CheckinController],
  providers: [
    { provide: CheckinService, useValue: { create, location: jest.fn() } },
    { provide: CheckinLifecycleService, useValue: { edit, changeStatus } },
  ],
})
class TestModule {}

describe('M4-BE-01 checkin API protocol', () => {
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

  it('requires auth and rejects invalid DTO before calling service', async () => {
    const path = `${baseUrl}/api/v1/checkins`;
    expect(
      (
        await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    const before = create.mock.calls.length;
    const response = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': randomUUID(),
        'idempotency-key': 'stable-key',
      },
      body: JSON.stringify({ activityId: 'bad-uuid', latitude: 23 }),
    });
    expect(response.status).toBe(400);
    expect(create.mock.calls.length).toBe(before);
  });

  it('passes the authenticated actor and stable key to the service', async () => {
    const actor = randomUUID();
    const activityId = randomUUID();
    const response = await fetch(`${baseUrl}/api/v1/checkins`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': actor,
        'idempotency-key': 'stable-key',
      },
      body: JSON.stringify({ activityId, title: '学习记录', text: '学习' }),
    });
    expect(response.status).toBe(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ activityId, text: '学习' }),
      actor,
      'stable-key',
      expect.any(String),
    );
  });

  it('validates bookId UUID before service and forwards valid bookId', async () => {
    const actor = randomUUID(),
      activityId = randomUUID(),
      bookId = randomUUID();
    const path = `${baseUrl}/api/v1/checkins`;
    const before = create.mock.calls.length;
    const bad = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': actor,
        'idempotency-key': 'book-key-1',
      },
      body: JSON.stringify({ activityId, bookId: '../other' }),
    });
    expect(bad.status).toBe(400);
    expect(create.mock.calls.length).toBe(before);
    const valid = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user': actor,
        'idempotency-key': 'book-key-2',
      },
      body: JSON.stringify({ activityId, bookId, title: '读书记录' }),
    });
    expect(valid.status).toBe(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ activityId, bookId }),
      actor,
      'book-key-2',
      expect.any(String),
    );
  });

  it('validates version requests and forwards lifecycle operations with actor and key', async () => {
    const id = randomUUID();
    const actor = randomUUID();
    const path = `${baseUrl}/api/v1/checkins/${id}`;
    const headers = {
      'content-type': 'application/json',
      'x-test-user': actor,
      'idempotency-key': 'version-key',
    };
    const invalid = await fetch(`${path}/versions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fileIds: ['bad-id'] }),
    });
    expect(invalid.status).toBe(400);
    const response = await fetch(`${path}/versions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '新版本' }),
    });
    expect(response.status).toBe(200);
    expect(edit).toHaveBeenCalledWith(
      id,
      actor,
      'version-key',
      expect.objectContaining({ text: '新版本' }),
      expect.any(String),
    );
    const denied = await fetch(path, {
      method: 'DELETE',
      headers: { 'idempotency-key': 'delete-key' },
    });
    expect(denied.status).toBe(403);
    const deleted = await fetch(path, {
      method: 'DELETE',
      headers: { 'x-test-user': actor, 'idempotency-key': 'delete-key' },
    });
    expect(deleted.status).toBe(200);
    expect(changeStatus).toHaveBeenCalledWith(
      id,
      actor,
      'delete-key',
      'DELETE',
      {},
      expect.any(String),
    );
  });
});
