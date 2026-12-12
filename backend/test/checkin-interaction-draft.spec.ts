import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { CheckinInteractionController } from '../src/modules/checkin/checkin-interaction.controller';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { InboxService } from '../src/modules/notification/inbox.service';
import { FileService } from '../src/modules/file/file.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';

describe('M8 interaction failure draft routes', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const targetId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const path = { id: targetId, draftId };
  const request = { authUser: { id: userId }, requestId: 'retry-request' } as RequestWithId;
  const updatedAt = new Date('2026-11-26T00:00:00Z');
  const expiresAt = new Date('2026-11-27T00:00:00Z');

  const draft = (snapshot: unknown, overrides: object = {}) => ({
    id: draftId,
    kind: 'INTERACTION',
    targetId,
    requestKey: 'original_key_123',
    snapshot,
    updatedAt,
    expiresAt,
    ...overrides,
  });

  it('only lists this user’s failed interactions after checking submission access', async () => {
    const assertReadable = jest.fn().mockResolvedValue(undefined);
    const listInteraction = jest.fn().mockResolvedValue([{ id: draftId }]);
    const controller = new CheckinInteractionController(
      { assertReadable } as unknown as CheckinInteractionService,
      { listInteraction } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.failed({ id: targetId }, request)).resolves.toEqual([{ id: draftId }]);
    expect(assertReadable).toHaveBeenCalledWith(targetId, userId);
    expect(listInteraction).toHaveBeenCalledWith(userId, targetId);
  });

  it('keeps the interaction kind and reply target when editing the body', async () => {
    const replaceInteraction = jest.fn().mockResolvedValue(undefined);
    const detail = jest
      .fn()
      .mockResolvedValue(draft({ kind: 'comment', content: '旧文', parentId: null, fileIds: [] }));
    const controller = new CheckinInteractionController(
      {
        assertReadable: jest.fn().mockResolvedValue(undefined),
      } as unknown as CheckinInteractionService,
      { detail, replaceInteraction } as unknown as ContentSafetyDraftService,
    );
    await controller.updateDraft(path, { content: '新文' }, request);
    expect(replaceInteraction).toHaveBeenCalledWith(userId, draftId, targetId, {
      kind: 'comment',
      content: '新文',
      parentId: null,
      fileIds: [],
      batchId: null,
    });
  });

  it('retries with the original key and draft version', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'public-comment' });
    const controller = new CheckinInteractionController(
      { create } as unknown as CheckinInteractionService,
      {
        detail: jest
          .fn()
          .mockResolvedValue(
            draft({ kind: 'comment', content: '修正', parentId: null, fileIds: [] }),
          ),
      } as unknown as ContentSafetyDraftService,
    );
    await controller.retryDraft(path, request);
    expect(create).toHaveBeenCalledWith(
      targetId,
      userId,
      'comment',
      '修正',
      'original_key_123',
      'retry-request',
      undefined,
      [],
      undefined,
      { id: draftId, updatedAt, expiresAt },
    );
  });

  it.each([
    draft(
      { kind: 'comment', content: '文字', parentId: null, fileIds: [] },
      { targetId: '44444444-4444-4444-8444-444444444444' },
    ),
    draft({ kind: 'unknown', content: '文字', parentId: null, fileIds: [] }),
    draft({ kind: 'comment', content: 42, parentId: null, fileIds: [] }),
  ])(
    'rejects wrong target or invalid snapshots before creating a public interaction',
    async (value) => {
      const create = jest.fn();
      const controller = new CheckinInteractionController(
        { create } as unknown as CheckinInteractionService,
        { detail: jest.fn().mockResolvedValue(value) } as unknown as ContentSafetyDraftService,
      );
      await expect(controller.retryDraft(path, request)).rejects.toHaveProperty('status');
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('rejects a stale draft version before inserting a public comment', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const execute = jest.fn().mockResolvedValue(0);
    const tx = { $queryRaw: query, $executeRaw: execute };
    const db = {
      $transaction: jest.fn(async (action: (client: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as PrismaService;
    const service = new CheckinInteractionService(
      db,
      {} as AuditService,
      {} as InboxService,
      {} as FileService,
      {
        assertTextAllowed: jest.fn().mockResolvedValue(undefined),
      } as unknown as ContentSafetyService,
    );
    Object.assign(service, {
      permission: jest.fn().mockResolvedValue({
        moderator: false,
        activity: { interactionEnabled: true },
        row: { userId },
      }),
    });
    await expect(
      service.create(
        targetId,
        userId,
        'comment',
        '修正',
        'original_key_123',
        'retry-request',
        undefined,
        [],
        undefined,
        { id: draftId, updatedAt, expiresAt },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
