import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import {
  MakeupActivityController,
  MakeupMeController,
  MakeupRequestController,
} from '../src/modules/makeup/makeup.controller';
import { MakeupService } from '../src/modules/makeup/makeup.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

const request = jest.fn().mockResolvedValue({ id: randomUUID(), status: 'PENDING' });
const requestForSubmission = jest
  .fn()
  .mockResolvedValue({ id: randomUUID(), activityId: randomUUID() });
const create = jest.fn().mockResolvedValue({
  id: randomUUID(),
  versionId: randomUUID(),
  targetDate: '2026-11-15',
  submittedAt: new Date(),
});
@Module({
  controllers: [MakeupActivityController, MakeupMeController, MakeupRequestController],
  providers: [
    { provide: ContentSafetyDraftService, useValue: {} },
    {
      provide: MakeupService,
      useValue: {
        request,
        requestForSubmission,
        getRule: jest.fn(),
        upsertRule: jest.fn(),
        listOwn: jest.fn(),
        listActivity: jest.fn(),
        review: jest.fn(),
      },
    },
    { provide: CheckinService, useValue: { create } },
  ],
})
class TestModule {}

describe('M4-BE-08 makeup API protocol', () => {
  let baseUrl = '';
  let close: () => Promise<void>;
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
    const middleware = new RequestIdMiddleware();
    app.use((req: RequestWithId, res: Response, next: NextFunction) =>
      middleware.use(req, res, next),
    );
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    close = () => app.close();
  });
  afterAll(async () => close());

  it('requires auth and rejects invalid target date', async () => {
    const url = `${baseUrl}/api/v1/activities/${randomUUID()}/makeup-requests`;
    expect((await fetch(url, { method: 'POST' })).status).toBe(403);
    const before = request.mock.calls.length;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'x-test-user': randomUUID(), 'content-type': 'application/json' },
      body: JSON.stringify({ targetDate: 'tomorrow' }),
    });
    expect(response.status).toBe(400);
    expect(request.mock.calls.length).toBe(before);
  });

  it('forwards actor, idempotency key and request ID for application and submission', async () => {
    const actor = randomUUID();
    const activityId = randomUUID();
    const applied = await fetch(`${baseUrl}/api/v1/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      headers: {
        'x-test-user': actor,
        'idempotency-key': 'stable-key',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ targetDate: '2026-11-15' }),
    });
    expect(applied.status).toBe(200);
    expect(request).toHaveBeenCalledWith(
      activityId,
      actor,
      expect.objectContaining({ targetDate: '2026-11-15' }),
      'stable-key',
      expect.any(String),
    );
    const id = randomUUID();
    const submitted = await fetch(`${baseUrl}/api/v1/makeup-requests/${id}/submission`, {
      method: 'POST',
      headers: {
        'x-test-user': actor,
        'idempotency-key': 'submit-key',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title: '补卡记录', text: '学习' }),
    });
    expect(submitted.status).toBe(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ text: '学习' }),
      actor,
      'submit-key',
      expect.any(String),
      expect.any(String),
    );
  });
});
