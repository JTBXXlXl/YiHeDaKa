import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NextFunction, Response } from 'express';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { RequestIdMiddleware, type RequestWithId } from '../src/common/http/request-id.middleware';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { GroupMemberAudioAccessController } from '../src/modules/group/group-member-audio-access.controller';
import { GroupMemberAudioAccessService } from '../src/modules/group/group-member-audio-access.service';

const grant = jest.fn().mockResolvedValue({
  fileId: randomUUID(),
  durationMs: 4500,
  url: 'https://example.test/signed',
  expiresAt: new Date(Date.now() + 60_000),
  mode: 'PREVIEW',
});
@Module({
  controllers: [GroupMemberAudioAccessController],
  providers: [
    { provide: GroupMemberAudioAccessService, useValue: { grant } },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class TestModule {}

describe('M11-BE-02 audio access HTTP contract', () => {
  const groupId = randomUUID(),
    submissionId = randomUUID(),
    fileId = randomUUID(),
    actorId = randomUUID();
  let baseUrl: string, close: () => Promise<void>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          if (!request.header('x-test-user')) return false;
          request.authUser = { id: actorId, status: 'ACTIVE' };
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
  afterAll(async () => {
    await close?.();
  });
  it('requires authentication, UUID path and a POST before asking the service for a short URL', async () => {
    const url = `${baseUrl}/api/v1/groups/${groupId}/checkins/${submissionId}/audio/${fileId}/access`;
    expect((await fetch(url, { method: 'POST' })).status).toBe(403);
    expect((await fetch(url, { headers: { 'x-test-user': actorId } })).status).toBe(404);
    expect(
      (
        await fetch(url.replace(fileId, 'bad-id'), {
          method: 'POST',
          headers: { 'x-test-user': actorId },
        })
      ).status,
    ).toBe(400);
    const response = await fetch(url, { method: 'POST', headers: { 'x-test-user': actorId } });
    expect(response.status).toBe(200);
    expect(grant).toHaveBeenCalledWith(
      actorId,
      groupId,
      submissionId,
      fileId,
      expect.stringMatching(/^req_/),
    );
    const body = (await response.json()) as { data: { mode: string; expiresAt: string } };
    expect(body.data.mode).toBe('PREVIEW');
    expect(new Date(body.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
  });
});
