import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { PrismaService } from '../src/database/prisma.service';
import { FileService } from '../src/modules/file/file.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { DailyFactService } from '../src/modules/statistics/daily-fact.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

const id = '11111111-1111-4111-8111-111111111111';
const actor = '22222222-2222-4222-8222-222222222222';
const key = 'checkin-operation-key';

describe('M8 checkin status failure recovery', () => {
  const check = jest.fn();
  const detail = jest.fn();
  const replace = jest.fn();
  const transaction = jest.fn();
  const db = {
    checkinOperation: { findUnique: jest.fn().mockResolvedValue(null) },
    checkinSubmission: {
      findUnique: jest.fn().mockResolvedValue({
        userId: actor,
        status: 'VALID',
        submittedAt: new Date(),
        deletedAt: null,
        activity: { ownerId: actor },
      }),
    },
    $transaction: transaction,
  } as unknown as PrismaService;
  const service = new CheckinLifecycleService(
    db,
    {} as FileService,
    {} as AuditService,
    {} as OutboxService,
    { assertTextAllowed: check } as unknown as ContentSafetyService,
    {} as DailyFactService,
    { detail, replaceCheckinAction: replace } as unknown as ContentSafetyDraftService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    db.checkinOperation.findUnique = jest.fn().mockResolvedValue(null);
    db.checkinSubmission.findUnique = jest.fn().mockResolvedValue({
      userId: actor,
      status: 'VALID',
      submittedAt: new Date(),
      deletedAt: null,
      activity: { ownerId: actor },
    });
  });

  it('saves the full operation context before a rejected status change', async () => {
    const rejected = new Error('review');
    check.mockRejectedValue(rejected);
    await expect(
      service.changeStatus(id, actor, key, 'VOID', { reason: 'bad' }, 'req'),
    ).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      actor,
      3,
      'bad',
      expect.objectContaining({
        kind: 'CHECKIN_ACTION',
        targetId: id,
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
        snapshot: { operation: 'VOID', key, reason: 'bad' },
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects another user’s draft before changing the record', async () => {
    detail.mockRejectedValue({ status: 404 });
    await expect(service.retryStatusDraft(id, actor, id, 'req')).rejects.toMatchObject({
      status: 404,
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('keeps the operation and request key fixed when editing a draft', async () => {
    const updatedAt = new Date('2026-11-26T02:00:00Z');
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'VOID', key, reason: 'old' },
      updatedAt,
    });
    replace.mockResolvedValue(undefined);
    await service.updateStatusDraft(id, actor, id, { reason: 'new' });
    expect(replace).toHaveBeenCalledWith(actor, id, id, updatedAt, {
      operation: 'VOID',
      key,
      reason: 'new',
    });
  });

  it('rechecks the edited reason without creating another draft on retry', async () => {
    const stopped = new Error('transaction reached');
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'VOID', key, reason: 'new' },
      id,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    check.mockResolvedValue(undefined);
    transaction.mockRejectedValue(stopped);
    await expect(service.retryStatusDraft(id, actor, id, 'req')).rejects.toBe(stopped);
    expect(check).toHaveBeenCalledWith(actor, 3, 'new', undefined);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('stores the complete edit request before an unsafe version write', async () => {
    const rejected = new Error('review');
    check.mockRejectedValue(rejected);
    const body = { title: 'new title', fileIds: [], reason: 'edit reason' };
    await expect(service.edit(id, actor, key, body, 'req')).rejects.toBe(rejected);
    expect(check).toHaveBeenCalledWith(
      actor,
      3,
      body.title,
      expect.objectContaining({
        kind: 'CHECKIN_ACTION',
        targetId: id,
        snapshot: { operation: 'EDIT', key, body },
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('keeps the original edit key when the owner replaces draft contents', async () => {
    const updatedAt = new Date('2026-11-26T02:00:00Z');
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'EDIT', key, body: { title: 'old' } },
      updatedAt,
    });
    const body = { title: 'new' };
    await service.updateEditDraft(id, actor, id, body);
    expect(replace).toHaveBeenCalledWith(actor, id, id, updatedAt, {
      operation: 'EDIT',
      key,
      body,
    });
  });

  it('rejects an edit draft bound to another check-in', async () => {
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: actor,
      snapshot: { operation: 'EDIT', key, body: { title: 'new' } },
    });
    await expect(service.retryEditDraft(id, actor, id, 'req')).rejects.toMatchObject({
      status: 404,
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('rejects a corrupted edit snapshot before review or version creation', async () => {
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'EDIT', key, body: { title: 'new', unexpected: true } },
    });
    await expect(service.retryEditDraft(id, actor, id, 'req')).rejects.toMatchObject({
      status: 404,
    });
    expect(check).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a stale draft when its original request key already wrote a version', async () => {
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'EDIT', key, body: { title: 'new' } },
      id,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    db.checkinOperation.findUnique = jest.fn().mockResolvedValue({
      submissionId: id,
      operation: 'EDIT',
      requestHash: createHash('sha256')
        .update(
          JSON.stringify({
            body: { title: 'new' },
            id,
            operation: 'EDIT',
          }),
        )
        .digest('hex'),
      versionId: id,
    });
    await expect(service.retryEditDraft(id, actor, id, 'req')).rejects.toMatchObject({
      status: 409,
    });
    expect(check).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a stale status draft when its original request key already changed status', async () => {
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'VOID', key, reason: 'bad' },
      id,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    db.checkinOperation.findUnique = jest.fn().mockResolvedValue({
      submissionId: id,
      operation: 'VOID',
      requestHash: createHash('sha256')
        .update(JSON.stringify({ body: { reason: 'bad' }, id, operation: 'VOID' }))
        .digest('hex'),
      versionId: null,
    });
    await expect(service.retryStatusDraft(id, actor, id, 'req')).rejects.toMatchObject({
      status: 409,
    });
    expect(check).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a concurrent status draft retry after the operation key wins elsewhere', async () => {
    check.mockResolvedValue(undefined);
    transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.changeStatus(id, actor, key, 'VOID', { reason: 'bad' }, 'req', {
        id,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rechecks edited text on retry without saving another draft', async () => {
    const stopped = new Error('transaction reached');
    detail.mockResolvedValue({
      kind: 'CHECKIN_ACTION',
      targetId: id,
      snapshot: { operation: 'EDIT', key, body: { title: 'updated' } },
      id,
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    check.mockResolvedValue(undefined);
    transaction.mockRejectedValue(stopped);
    await expect(service.retryEditDraft(id, actor, id, 'req')).rejects.toBe(stopped);
    expect(check).toHaveBeenCalledWith(actor, 3, 'updated', undefined);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
