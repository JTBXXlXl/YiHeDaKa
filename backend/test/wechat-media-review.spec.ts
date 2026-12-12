import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';

describe('WeChat media result state changes', () => {
  const file = {
    id: '11111111-1111-4111-8111-111111111111',
    ownerId: '22222222-2222-4222-8222-222222222222',
    objectKey: 'sealed/file',
    etag: 'etag',
    mimeType: 'image/png',
    category: 'IMAGE',
    sizeBytes: 100n,
    auditStatus: 'PENDING',
    status: 'UPLOADED',
    deletedAt: null,
    uploadedAt: new Date(),
  };

  function setup(current: Omit<typeof file, 'deletedAt'> & { deletedAt: Date | null } = file) {
    const query = jest
      .fn()
      .mockResolvedValueOnce([current])
      .mockResolvedValueOnce([{ objectKey: 'sealed/file', etag: 'etag' }]);
    const execute = jest.fn().mockResolvedValue(1);
    const tx = { $queryRaw: query, $executeRaw: execute };
    const db = { $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
    const audit = { write: jest.fn().mockResolvedValue(undefined) };
    const service = new WechatMediaReviewService(
      db as unknown as PrismaService,
      {} as StorageGateway,
      {} as ContentSafetyService,
      audit as unknown as AuditService,
    );
    return { service, execute, audit };
  }

  it('updates a matching pending file and records a decision', async () => {
    const { service, execute, audit } = setup();
    await expect(service.applyResult('trace', 'pass', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls[2]).toContain('FILE_REVIEW_PASSED');
    expect(audit.write).toHaveBeenCalledTimes(1);
  });

  it('keeps a review decision pending while recording the result', async () => {
    const { service, execute, audit } = setup();
    await expect(service.applyResult('trace', 'review', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(1); // review row only; file remains PENDING
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { decision: 'REVIEW' } }),
      expect.anything(),
    );
  });

  it('creates one rejection notification in the result transaction', async () => {
    const { service, execute } = setup();
    await expect(service.applyResult('trace', 'risky', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls[2]).toContain('FILE_REVIEW_REJECTED');
  });

  it('does not approve a deleted or changed file', async () => {
    const { service, execute, audit } = setup({ ...file, deletedAt: new Date() });
    await expect(service.applyResult('trace', 'pass', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(1); // only marks the callback ignored
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('rejects a mismatched appid before reading the database', async () => {
    const { service, execute } = setup();
    await expect(service.applyResult('trace', 'pass', 'other-app', 'wx-test')).resolves.toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it('accepts a pass received after 60 minutes but within 24 hours', async () => {
    const { service, execute, audit } = setup({
      ...file,
      uploadedAt: new Date(Date.now() - 61 * 60 * 1000),
    });
    await expect(service.applyResult('trace', 'pass', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(audit.write).toHaveBeenCalledTimes(1);
  });

  it('does not publish a pass received after 24 hours', async () => {
    const { service, execute, audit } = setup({
      ...file,
      uploadedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await expect(service.applyResult('trace', 'pass', 'wx-test', 'wx-test')).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('records an expired file and notifies its owner in one transaction', async () => {
    const query = jest.fn().mockResolvedValue([{ id: file.id, ownerId: file.ownerId }]);
    const execute = jest.fn().mockResolvedValue(1);
    const tx = { $queryRaw: query, $executeRaw: execute };
    const audit = { write: jest.fn().mockResolvedValue(undefined) };
    const service = new WechatMediaReviewService(
      {
        $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService,
      {} as StorageGateway,
      {} as ContentSafetyService,
      audit as unknown as AuditService,
    );
    await expect(service.expire(file.id)).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(2);
    const sql = (execute.mock.calls as unknown[][]).map((call) => String(call[0]));
    expect(sql[0]).toContain('TIMED_OUT');
    expect(sql[1]).toContain('FILE_REVIEW_TIMED_OUT');
    expect(sql.join('')).not.toContain("audit_status='REJECTED'");
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { decision: 'TIMED_OUT' } }),
      tx,
    );
  });

  it('keeps a new upload unapproved when WeChat rejects the media request', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const db = {
      file: { findUnique: jest.fn().mockResolvedValue(file) },
      $executeRaw: execute,
    };
    const safety = { requestMediaReview: jest.fn().mockRejectedValue(new Error('unavailable')) };
    const storage = { safetyReviewUrl: jest.fn().mockReturnValue('https://example.test/test.png') };
    const service = new WechatMediaReviewService(
      db as unknown as PrismaService,
      storage as unknown as StorageGateway,
      safety as unknown as ContentSafetyService,
      {} as AuditService,
    );
    await expect(service.submit(file.id)).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(2); // claim, then mark failed for retry
    const calls = execute.mock.calls as unknown[][];
    const attemptedAt = calls[0]?.find((value) => value instanceof Date);
    expect(attemptedAt).toBeInstanceOf(Date);
    expect(calls[1]).toContain(attemptedAt); // stale attempts cannot change a later retry
    expect(safety.requestMediaReview).toHaveBeenCalledTimes(1);
  });
});
