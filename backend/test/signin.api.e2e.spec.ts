import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import {
  SigninController,
  SigninSessionController,
} from '../src/modules/checkin/signin.controller';
import { SigninService } from '../src/modules/checkin/signin.service';
import { SigninQrService } from '../src/modules/checkin/signin-qr.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

const createSession = jest.fn().mockResolvedValue({ id: randomUUID() });
const sign = jest.fn().mockResolvedValue({ id: randomUUID() });
const issue = jest.fn().mockResolvedValue({
  token: 'token',
  expiresAt: new Date(),
  rotationSeconds: 45,
  scene: 'abcdefghijklmnopqrstuv',
  qrContent: 'easyhe.signin.v1:token',
});
const scan = jest.fn().mockResolvedValue({ id: randomUUID() });
const resolveScene = jest.fn().mockResolvedValue('x'.repeat(40));
const closeSession = jest
  .fn()
  .mockResolvedValue({ id: randomUUID(), status: 'CLOSED', closedAt: new Date() });
@Module({
  controllers: [SigninController, SigninSessionController],
  providers: [
    { provide: ContentSafetyDraftService, useValue: {} },
    { provide: SigninService, useValue: { createSession, sign } },
    {
      provide: SigninQrService,
      useValue: { issue, scan, resolveScene, close: closeSession },
    },
  ],
})
class TestModule {}

describe('M4-BE-05 signin HTTP protocol', () => {
  let baseUrl: string;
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
          request.requestId = 'req_test';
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

  it('requires auth and validates activity, session and body', async () => {
    expect(
      (await fetch(`${baseUrl}/api/v1/checkin-sessions/${randomUUID()}/signin`, { method: 'POST' }))
        .status,
    ).toBe(403);
    const headers = {
      'x-test-user': randomUUID(),
      'idempotency-key': 'validkey-123',
      'content-type': 'application/json',
    };
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/invalid/signin`, {
          method: 'POST',
          headers,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/activities/${randomUUID()}/checkin-sessions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ title: '', startsAt: 'bad', endsAt: 'bad' }),
        })
      ).status,
    ).toBe(400);
  });

  it('passes actor, key and request to service', async () => {
    const actor = randomUUID();
    const activityId = randomUUID();
    const sessionId = randomUUID();
    const headers = {
      'x-test-user': actor,
      'idempotency-key': 'validkey-123',
      'content-type': 'application/json',
    };
    const body = {
      title: 'Morning',
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 60000).toISOString(),
    };
    expect(
      (
        await fetch(`${baseUrl}/api/v1/activities/${activityId}/checkin-sessions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(200);
    expect(createSession).toHaveBeenCalledWith(activityId, actor, body, 'validkey-123', 'req_test');
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/${sessionId}/signin`, {
          method: 'POST',
          headers,
        })
      ).status,
    ).toBe(200);
    expect(sign).toHaveBeenCalledWith(sessionId, actor, 'validkey-123', 'req_test');
  });

  it('routes QR issuance, scanning and close with validation', async () => {
    const actor = randomUUID();
    const sessionId = randomUUID();
    const headers = {
      'x-test-user': actor,
      'idempotency-key': 'validkey-123',
      'content-type': 'application/json',
    };
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/${sessionId}/qr-token`, {
          method: 'POST',
          headers,
        })
      ).status,
    ).toBe(200);
    expect(issue).toHaveBeenCalledWith(sessionId, actor);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/scan`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ token: 'bad' }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/scan`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);
    const token = 'x'.repeat(40);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/scan`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ token }),
        })
      ).status,
    ).toBe(200);
    expect(scan).toHaveBeenCalledWith(
      token,
      actor,
      'validkey-123',
      'req_test',
      expect.any(String),
      undefined,
    );
    const scene = 'abcdefghijklmnopqrstuv';
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/scan`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ scene }),
        })
      ).status,
    ).toBe(200);
    expect(resolveScene).toHaveBeenCalledWith(scene);
    expect(scan).toHaveBeenCalledWith(
      'x'.repeat(40),
      actor,
      'validkey-123',
      'req_test',
      expect.any(String),
      undefined,
    );
    expect(
      (
        await fetch(`${baseUrl}/api/v1/checkin-sessions/${sessionId}/close`, {
          method: 'POST',
          headers,
        })
      ).status,
    ).toBe(200);
    expect(closeSession).toHaveBeenCalledWith(sessionId, actor, 'req_test');
  });
});
