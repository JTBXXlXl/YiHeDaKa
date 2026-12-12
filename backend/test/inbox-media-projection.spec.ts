import { PrismaService } from '../src/database/prisma.service';
import { InboxService } from '../src/modules/notification/inbox.service';

describe('owner media inbox projection', () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const fileId = '22222222-2222-4222-8222-222222222222';

  it('keeps the target only while the file remains accessible to its owner', async () => {
    const rows = [true, false].map((fileAccessible, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index}`,
      kind: 'FILE_REVIEW_REJECTED',
      actorId: null,
      submissionId: null,
      targetId: fileId,
      itemCount: 1,
      bucketDate: null,
      readAt: null,
      createdAt: new Date(),
      canOpen: false,
      fileAccessible,
      fileCategory: fileAccessible ? 'IMAGE' : null,
      fileAuditStatus: fileAccessible ? 'REJECTED' : null,
      fileUploadedAt: fileAccessible ? new Date() : null,
      draftAccessible: false,
      draftKind: null,
      draftDecision: null,
      draftExpiresAt: null,
    }));
    const db = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce(rows)
        .mockResolvedValueOnce([{ count: 2 }])
        .mockResolvedValueOnce([{ count: 2 }]),
    };
    const result = await new InboxService(db as unknown as PrismaService).list(ownerId, 1, 20);
    expect(result.items[0]).toMatchObject({
      targetId: fileId,
      fileCategory: 'IMAGE',
      fileAuditStatus: 'REJECTED',
    });
    expect(result.items[1]).toMatchObject({
      targetId: null,
      fileCategory: null,
      fileAuditStatus: null,
      fileUploadedAt: null,
    });
  });
});
