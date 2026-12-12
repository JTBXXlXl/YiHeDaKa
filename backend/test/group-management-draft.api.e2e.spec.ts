import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { GroupManagementController } from '../src/modules/group/group-management.controller';
import { GroupManagementService } from '../src/modules/group/group-management.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

describe('M8 group management draft HTTP boundary', () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  const groupId = randomUUID();
  const target = randomUUID();
  const draftId = randomUUID();
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-12-03T00:00:00Z');
  const detail = jest.fn();
  const remove = jest.fn().mockResolvedValue({ memberStatus: 'REMOVED' });
  const replaceGroupManagement = jest.fn().mockResolvedValue(undefined);
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [GroupManagementController],
      providers: [
        {
          provide: GroupManagementService,
          useValue: {
            remove,
            assertCanManageMemberAction: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: ContentSafetyDraftService, useValue: { detail, replaceGroupManagement } },
      ],
    })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => RequestWithId } }) => {
          const request = context.switchToHttp().getRequest();
          const userId = request.header('x-test-user');
          if (!userId) return false;
          request.authUser = { id: userId, status: 'ACTIVE' };
          request.requestId = 'draft-http';
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => app.close());

  beforeEach(() => {
    detail.mockReset();
    remove.mockClear();
    replaceGroupManagement.mockClear();
    detail.mockImplementation((userId: string) => {
      if (userId !== owner)
        return Promise.reject(
          new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND),
        );
      return Promise.resolve({
        id: draftId,
        kind: 'GROUP_MANAGEMENT',
        targetId: groupId,
        snapshot: { action: 'REMOVE', groupId, targetUserId: target, reason: '原原因' },
        updatedAt,
        expiresAt,
      });
    });
  });

  const path = (memberId = target) =>
    `/api/v1/groups/${groupId}/members/${memberId}/remove/drafts/${draftId}`;

  it('requires authentication before reading a private draft', async () => {
    const response = await fetch(`${baseUrl}${path()}/retry`, { method: 'POST' });
    expect(response.status).toBe(403);
    expect(detail).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('does not retry another user’s draft', async () => {
    const response = await fetch(`${baseUrl}${path()}/retry`, {
      method: 'POST',
      headers: { 'x-test-user': stranger },
    });
    expect(response.status).toBe(404);
    expect(remove).not.toHaveBeenCalled();
  });

  it('rejects a different member path before applying the operation', async () => {
    const response = await fetch(`${baseUrl}${path(randomUUID())}/retry`, {
      method: 'POST',
      headers: { 'x-test-user': owner },
    });
    expect(response.status).toBe(409);
    expect(remove).not.toHaveBeenCalled();
  });

  it('uses the stored draft version on a valid HTTP retry', async () => {
    const response = await fetch(`${baseUrl}${path()}/retry`, {
      method: 'POST',
      headers: { 'x-test-user': owner },
    });
    expect(response.status).toBe(200);
    expect(remove).toHaveBeenCalledWith(owner, groupId, target, 'draft-http', '原原因', {
      id: draftId,
      updatedAt,
      expiresAt,
    });
  });
});
