import { GroupMemberCheckinService } from '../src/modules/group/group-member-checkin.service';
import { PrismaService } from '../src/database/prisma.service';

describe('M11-SLICE-01 member checkin scope', () => {
  const joinedAt = new Date('2026-11-01T00:00:00Z');
  const leftAt = new Date('2026-11-10T00:00:00Z');
  const member = { userId: 'target', role: 'MEMBER', status: 'LEFT', joinedAt, leftAt };
  const requester = { userId: 'owner', role: 'OWNER', status: 'ACTIVE' };
  const row = {
    id: 'submission',
    userId: 'target',
    submittedAt: new Date('2026-11-05T00:00:00Z'),
    targetDate: new Date('2026-11-05T00:00:00Z'),
    status: 'VALID',
    currentVersion: 1,
    activity: { id: 'activity', title: '读书', groupId: 'group', ownerId: 'owner' },
    versions: [
      {
        contentText: '内容',
        bookId: null,
        bookTitle: null,
        location: null,
        files: [
          {
            position: 0,
            file: {
              id: 'audio',
              category: 'AUDIO',
              originalName: 'a.m4a',
              mimeType: 'audio/mp4',
              sizeBytes: BigInt(10),
              status: 'BOUND',
              auditStatus: 'PASSED',
              audioDurationMs: 4500,
            },
          },
          {
            position: 1,
            file: {
              id: 'image',
              category: 'IMAGE',
              originalName: 'a.png',
              mimeType: 'image/png',
              sizeBytes: BigInt(20),
              status: 'BOUND',
            },
          },
        ],
      },
    ],
  };
  const db = {
    group: { findUnique: jest.fn() },
    groupMember: { findUnique: jest.fn() },
    checkinSubmission: { findUnique: jest.fn(), count: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new GroupMemberCheckinService(db as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    db.group.findUnique.mockResolvedValue({ id: 'group', status: 'ACTIVE' });
    db.groupMember.findUnique.mockImplementation(
      ({ where }: { where: { groupId_userId: { userId: string } } }) =>
        Promise.resolve(where.groupId_userId.userId === 'owner' ? requester : member),
    );
    db.checkinSubmission.findUnique.mockResolvedValue(row);
  });

  it('allows owner to see only graph/text of an in-tenure group submission', async () => {
    const result = await service.detail('owner', 'group', 'submission');
    expect(result.contentText).toBe('内容');
    expect(result.files.map((file) => file.id)).toEqual(['image']);
    expect(result.audioAvailable).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/objectKey|https?:\/\//);
  });

  it('rejects records after exit and personal activity records', async () => {
    db.checkinSubmission.findUnique.mockResolvedValueOnce({
      ...row,
      submittedAt: new Date('2026-11-11T00:00:00Z'),
    });
    await expect(service.detail('owner', 'group', 'submission')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    db.checkinSubmission.findUnique.mockResolvedValueOnce({
      ...row,
      activity: { ...row.activity, groupId: null },
    });
    await expect(service.detail('owner', 'group', 'submission')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('applies the same membership interval to list queries', async () => {
    let captured: unknown;
    db.checkinSubmission.count.mockImplementation((input: unknown) => {
      captured = input;
      return Promise.resolve(0);
    });
    db.checkinSubmission.findMany.mockResolvedValue([]);
    db.$transaction.mockResolvedValue([0, []]);
    const result = await service.list('owner', 'group', 'target', { page: 1, pageSize: 20 });
    expect(result.items).toEqual([]);
    const query = captured as {
      where: { submittedAt: { gte: Date; lte: Date }; activity: { groupId: string } };
    };
    expect(query.where.submittedAt).toEqual({ gte: joinedAt, lte: leftAt });
    expect(query.where.activity.groupId).toBe('group');
  });

  it('forbids an ordinary group member even when allowViewOthers is enabled elsewhere', async () => {
    db.groupMember.findUnique.mockResolvedValue(member);
    await expect(service.detail('ordinary', 'group', 'submission')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
