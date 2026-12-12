import { allowContentSafety } from './content-safety.stub';
import { GroupService } from '../src/modules/group/group.service';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';

describe('group cover display', () => {
  const ownerId = 'owner';
  const coverFileId = 'cover';
  const row = {
    id: 'group',
    ownerId,
    name: 'group name',
    description: null,
    tags: [],
    coverFileId,
    visibility: 'DISCOVERABLE',
    joinPolicy: 'OPEN',
    owner: { nickname: 'owner', avatarUrl: null },
    _count: { members: 1 },
    members: [],
    applications: [],
  };

  function service(coverUrl: string | null) {
    const db = {
      group: { count: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn().mockResolvedValue([1, [row]]),
    } as unknown as PrismaService;
    const avatars = {
      presentMany: jest.fn().mockResolvedValueOnce([null]).mockResolvedValueOnce([coverUrl]),
    } as unknown as AvatarUrlPresenter;
    return new GroupService(
      db,
      {} as AuditService,
      {} as OutboxService,
      avatars,
      allowContentSafety,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
  }

  const page = { page: 1, pageSize: 20 };

  it('hides an unapproved cover file ID and URL from another reader', async () => {
    const result = await service(null).search('reader', page);
    expect(result.items[0]).toMatchObject({ coverFileId: null, coverUrl: null });
  });

  it('shows the approved cover file ID and URL', async () => {
    const result = await service('https://example.test/cover').search('reader', page);
    expect(result.items[0]).toMatchObject({
      coverFileId,
      coverUrl: 'https://example.test/cover',
    });
  });

  it('keeps the cover file ID visible to its owner while pending', async () => {
    const result = await service(null).search(ownerId, page);
    expect(result.items[0]).toMatchObject({ coverFileId, coverUrl: null });
  });
});
