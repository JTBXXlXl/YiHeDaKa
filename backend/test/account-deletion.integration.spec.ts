import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import {
  FileStatus,
  GroupMemberStatus,
  GroupRole,
  GroupStatus,
  GroupVisibility,
  PhoneBindingSource,
  PhoneBindingStatus,
  PrismaClient,
  UploadCategory,
  UploadStatus,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccountDeletionService } from '../src/modules/auth/account-deletion.service';

describe('M8-BE-03 account deletion', () => {
  const prisma = new PrismaClient();
  const client = prisma as unknown as PrismaService;
  const service = new AccountDeletionService(
    client,
    new AuditService(client),
    new OutboxService(client),
  );
  const userIds: string[] = [];
  const groupIds: string[] = [];
  const fileIds: string[] = [];
  const sessionIds: string[] = [];
  const jobIds: string[] = [];

  beforeAll(() => prisma.$connect());

  afterAll(async () => {
    if (jobIds.length) await prisma.fileDeletionJob.deleteMany({ where: { id: { in: jobIds } } });
    if (fileIds.length) await prisma.file.deleteMany({ where: { id: { in: fileIds } } });
    if (sessionIds.length)
      await prisma.uploadSession.deleteMany({ where: { id: { in: sessionIds } } });
    if (groupIds.length) {
      await prisma.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
      await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
    }
    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: [...userIds, ...jobIds] } },
      select: { id: true },
    });
    await prisma.processedEvent.deleteMany({
      where: { eventId: { in: events.map((e) => e.id) } },
    });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...userIds, ...jobIds] } },
    });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userPhoneBinding.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.platformUserRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.inboxMessage.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.feedbackTicket.deleteMany({
      where: { OR: [{ userId: { in: userIds } }, { assigneeId: { in: userIds } }] },
    });
    for (const id of userIds) {
      await prisma.$executeRaw`DELETE FROM wechat_subscription_grants WHERE user_id=${id}::uuid`;
      await prisma.$executeRaw`DELETE FROM user_reminder_preferences WHERE user_id=${id}::uuid`;
      await prisma.$executeRaw`DELETE FROM reminder_rules WHERE user_id=${id}::uuid`;
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  async function createUser(openidPrefix = 'del') {
    const user = await prisma.user.create({
      data: {
        openid: `${openidPrefix}_${randomUUID().replace(/-/g, '')}`,
        nickname: '待注销',
        avatarUrl: 'https://example.com/a.png',
        bio: 'bio',
      },
    });
    userIds.push(user.id);
    return user;
  }

  it('preflight reports GROUP_OWNER / PLATFORM_ROLE blockers', async () => {
    const owner = await createUser('block');
    const group = await prisma.group.create({
      data: {
        name: `del-block-${owner.id.slice(0, 8)}`,
        ownerId: owner.id,
        visibility: GroupVisibility.PRIVATE,
        status: GroupStatus.ACTIVE,
      },
    });
    groupIds.push(group.id);
    await prisma.groupMember.create({
      data: {
        groupId: group.id,
        userId: owner.id,
        role: GroupRole.OWNER,
        status: GroupMemberStatus.ACTIVE,
      },
    });
    await prisma.platformUserRole.create({
      data: { userId: owner.id, role: 'PLATFORM_SUPPORT' },
    });

    const preflight = await service.preflight(owner.id);
    expect(preflight.canDelete).toBe(false);
    expect(preflight.blockers.sort()).toEqual(['GROUP_OWNER', 'PLATFORM_ROLE'].sort());
    await expect(service.confirm(owner.id, true, 'req_blocked')).rejects.toMatchObject({
      code: 'ACCOUNT_DELETION_BLOCKED',
    });
    try {
      await service.confirm(owner.id, true, 'req_blocked2');
      fail('expected ACCOUNT_DELETION_BLOCKED');
    } catch (error) {
      const err = error as { code?: string; details?: { blockers?: string[] } };
      expect(err.code).toBe('ACCOUNT_DELETION_BLOCKED');
      expect(err.details?.blockers?.sort()).toEqual(['GROUP_OWNER', 'PLATFORM_ROLE'].sort());
    }
  });

  it('confirms soft delete, anonymizes, revokes sessions, scrubs phone, enqueues files', async () => {
    const user = await createUser('wxkeep');
    const originalOpenid = user.openid;
    await prisma.authSession.create({
      data: {
        userId: user.id,
        accessTokenHash: 'a'.repeat(64),
        refreshTokenHash: 'b'.repeat(64),
        accessExpiresAt: new Date(Date.now() + 3600_000),
        refreshExpiresAt: new Date(Date.now() + 86400_000),
      },
    });
    await prisma.userPhoneBinding.create({
      data: {
        userId: user.id,
        countryCode: '86',
        phoneCiphertext: 'cipher-secret-phone',
        phoneHash: 'c'.repeat(64),
        phoneMasked: '+86 138****8000',
        source: PhoneBindingSource.WECHAT_DYNAMIC_CODE,
        status: PhoneBindingStatus.ACTIVE,
      },
    });
    await prisma.inboxMessage.create({
      data: {
        userId: user.id,
        kind: 'LIKE_SUMMARY',
        dedupeKey: `del_inbox_${user.id}`,
      },
    });
    await prisma.$executeRaw`INSERT INTO user_reminder_preferences (user_id,incomplete_opt_out)
      VALUES (${user.id}::uuid,false) ON CONFLICT (user_id) DO NOTHING`;

    const upload = await prisma.uploadSession.create({
      data: {
        ownerId: user.id,
        batchId: randomUUID(),
        requestKey: `del_${user.id.slice(0, 8)}`,
        requestHash: 'd'.repeat(64),
        bucket: 'test',
        objectKey: `del/${user.id}/${randomUUID()}`,
        originalName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 10n,
        category: UploadCategory.IMAGE,
        status: UploadStatus.UPLOADED,
        expiresAt: new Date(Date.now() + 3600_000),
        uploadedAt: new Date(),
      },
    });
    sessionIds.push(upload.id);
    const file = await prisma.file.create({
      data: {
        uploadSessionId: upload.id,
        ownerId: user.id,
        bucket: 'test',
        objectKey: upload.objectKey,
        originalName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 10n,
        category: UploadCategory.IMAGE,
        status: FileStatus.UPLOADED,
        uploadedAt: new Date(),
      },
    });
    fileIds.push(file.id);

    const preflight = await service.preflight(user.id);
    expect(preflight).toEqual({ canDelete: true, blockers: [] });

    const result = await service.confirm(user.id, true, 'req_delete_ok');
    expect(result.status).toBe('DELETED');
    expect(result.id).toBe(user.id);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.status).toBe(UserStatus.DELETED);
    expect(stored.nickname).toBe('已注销用户');
    expect(stored.openid).toBe(`deleted:${user.id}`);
    expect(stored.avatarUrl).toBeNull();
    expect(stored.deletedAt).toBeTruthy();

    const sessions = await prisma.authSession.findMany({ where: { userId: user.id } });
    expect(sessions.every((s) => s.revokedAt != null)).toBe(true);

    const binding = await prisma.userPhoneBinding.findFirstOrThrow({ where: { userId: user.id } });
    expect(binding.status).toBe(PhoneBindingStatus.UNBOUND);
    expect(binding.phoneCiphertext).toBe('scrubbed');
    expect(binding.phoneMasked).toBe('****');
    expect(binding.phoneHash).not.toBe('c'.repeat(64));

    expect(await prisma.inboxMessage.count({ where: { userId: user.id } })).toBe(0);

    const prefs = await prisma.$queryRaw<Array<{ incomplete_opt_out: boolean }>>`
      SELECT incomplete_opt_out FROM user_reminder_preferences WHERE user_id=${user.id}::uuid`;
    expect(prefs[0]?.incomplete_opt_out).toBe(true);

    const job = await prisma.fileDeletionJob.findUniqueOrThrow({
      where: { uploadSessionId: upload.id },
    });
    jobIds.push(job.id);
    expect(job.reason).toBe('ACCOUNT_DELETION');
    expect(
      await prisma.file.findUniqueOrThrow({ where: { id: file.id } }).then((f) => f.status),
    ).toBe(FileStatus.DELETING);

    expect(
      await prisma.auditLog.count({
        where: { actorId: user.id, action: 'AUTH_ACCOUNT_DELETED' },
      }),
    ).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: user.id, action: 'AUTH_ACCOUNT_DELETED' },
    });
    expect(JSON.stringify(audit.metadata ?? {})).not.toMatch(/138|cipher|phone/i);

    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: user.id, eventType: 'Auth.AccountDeleted' },
      }),
    ).toBe(1);

    const again = await service.confirm(user.id, true, 'req_delete_idem');
    expect(again.status).toBe('DELETED');
    expect(
      await prisma.auditLog.count({
        where: { actorId: user.id, action: 'AUTH_ACCOUNT_DELETED' },
      }),
    ).toBe(1);

    await expect(service.preflight(user.id)).rejects.toMatchObject({
      code: 'ACCOUNT_ALREADY_DELETED',
    });

    const reborn = await prisma.user.create({
      data: { openid: originalOpenid, nickname: '新号' },
    });
    userIds.push(reborn.id);
    expect(reborn.id).not.toBe(user.id);
  });
});
