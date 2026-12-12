import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { GroupMemberCheckinController } from '../src/modules/group/group-member-checkin.controller';
import { GroupMemberCheckinService } from '../src/modules/group/group-member-checkin.service';

const list = jest
  .fn()
  .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, audioAvailable: false });
const detail = jest.fn().mockResolvedValue({
  submissionId: randomUUID(),
  recordingCount: 1,
  totalAudioDurationMs: 4500,
  audioAvailable: false,
});
const listByGroup = jest
  .fn()
  .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
@Module({
  controllers: [GroupMemberCheckinController],
  providers: [
    { provide: GroupMemberCheckinService, useValue: { list, detail } },
    { provide: CheckinFeedService, useValue: { listByGroup } },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
class TestModule {}

describe('M11-BE-01 member checkin HTTP contract', () => {
  const groupId = randomUUID(),
    userId = randomUUID(),
    requesterId = randomUUID(),
    submissionId = randomUUID();
  let baseUrl: string, close: () => Promise<void>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          if (!request.header('x-test-user')) return false;
          request.authUser = { id: requesterId, status: 'ACTIVE' };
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
  afterAll(async () => {
    await close?.();
  });
  it('validates status, pagination, IDs and authentication', async () => {
    const url = `${baseUrl}/api/v1/groups/${groupId}/members/${userId}/checkins`;
    expect((await fetch(url)).status).toBe(403);
    for (const suffix of ['?status=INVALID', '?pageSize=51', '?bookId=wrong', '?from=bad']) {
      expect((await fetch(url + suffix, { headers: { 'x-test-user': requesterId } })).status).toBe(
        400,
      );
    }
    const good = await fetch(`${url}?status=VALID&page=1&pageSize=20`, {
      headers: { 'x-test-user': requesterId },
    });
    expect(good.status).toBe(200);
    expect(list).toHaveBeenCalledWith(
      requesterId,
      groupId,
      userId,
      expect.objectContaining({ status: 'VALID', page: 1, pageSize: 20 }),
    );
    const detailResponse = await fetch(
      `${baseUrl}/api/v1/groups/${groupId}/checkins/${submissionId}`,
      { headers: { 'x-test-user': requesterId } },
    );
    expect(detailResponse.status).toBe(200);
    expect(detail).toHaveBeenCalledWith(requesterId, groupId, submissionId);
  });
});
