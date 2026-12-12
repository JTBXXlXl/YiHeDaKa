import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { SigninProgressController } from '../src/modules/checkin/signin-progress.controller';
import { SigninProgressService } from '../src/modules/checkin/signin-progress.service';
import { SigninMemberFilter } from '../src/modules/checkin/signin-progress.dto';

const progress = jest.fn().mockResolvedValue({
  sessionId: randomUUID(),
  expected: 0,
  signed: 0,
  unsigned: 0,
  completionRate: 0,
});
const members = jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
@Module({
  controllers: [SigninProgressController],
  providers: [{ provide: SigninProgressService, useValue: { progress, members } }],
})
class TestModule {}

describe('M4-BE-07 progress polling HTTP protocol', () => {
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

  it('requires login and validates session, pagination and status', async () => {
    const id = randomUUID();
    const headers = { 'x-test-user': randomUUID() };
    expect((await fetch(`${baseUrl}/api/v1/checkin-sessions/${id}/progress`)).status).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/checkin-sessions/invalid/progress`, { headers })).status,
    ).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/v1/checkin-sessions/${id}/members?pageSize=101`, { headers }))
        .status,
    ).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/v1/checkin-sessions/${id}/members?status=OTHER`, { headers }))
        .status,
    ).toBe(400);
  });

  it('passes actor and stable page filter to service', async () => {
    const id = randomUUID();
    const actor = randomUUID();
    const headers = { 'x-test-user': actor };
    expect(
      (await fetch(`${baseUrl}/api/v1/checkin-sessions/${id}/progress`, { headers })).status,
    ).toBe(200);
    expect(progress).toHaveBeenCalledWith(id, actor);
    expect(
      (
        await fetch(
          `${baseUrl}/api/v1/checkin-sessions/${id}/members?page=2&pageSize=1&status=SIGNED`,
          { headers },
        )
      ).status,
    ).toBe(200);
    expect(members).toHaveBeenCalledWith(
      id,
      actor,
      expect.objectContaining({ page: 2, pageSize: 1, status: SigninMemberFilter.SIGNED }),
    );
  });
});
