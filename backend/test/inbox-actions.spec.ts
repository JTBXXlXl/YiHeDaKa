import { PrismaService } from '../src/database/prisma.service';
import { InboxService } from '../src/modules/notification/inbox.service';

describe('inbox actions', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const messageId = '22222222-2222-4222-8222-222222222222';

  it('marks only the current user’s visible unread messages', async () => {
    const db = { $executeRaw: jest.fn().mockResolvedValue(3) };
    const result = await new InboxService(db as unknown as PrismaService).readAll(userId);
    expect(result).toEqual({ updatedCount: 3 });
    const [sql, boundUser] = db.$executeRaw.mock.calls[0] as [TemplateStringsArray, string];
    expect(sql.join('?')).toContain('user_id=?::uuid AND read_at IS NULL AND item_count>0');
    expect(boundUser).toBe(userId);
  });

  it('deletes only a message owned by the current user and hides unknown IDs', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: messageId }]).mockResolvedValueOnce([]) };
    const service = new InboxService(db as unknown as PrismaService);
    await expect(service.delete(userId, messageId)).resolves.toEqual({ id: messageId });
    const [sql, boundId, boundUser] = db.$queryRaw.mock.calls[0] as [TemplateStringsArray, string, string];
    expect(sql.join('?')).toContain('id=?::uuid AND user_id=?::uuid');
    expect([boundId, boundUser]).toEqual([messageId, userId]);
    await expect(service.delete(userId, messageId)).rejects.toMatchObject({ status: 404 });
  });
});
