import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { FeedbackService } from '../src/modules/feedback/feedback.service';
import { StaffFeedbackService } from '../src/modules/feedback/staff-feedback.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';

describe('M7-BE-03 staff platform roles and feedback queue', () => {
  const db = new PrismaClient();
  const encryptionKey = randomBytes(32).toString('base64');
  const config = {
    get: (key: keyof EnvironmentVariables) =>
      key === 'PHONE_ENCRYPTION_KEY' ? encryptionKey : '',
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const audit = new AuditService(db as unknown as PrismaService);
  const roles = new PlatformRoleService(db as unknown as PrismaService, audit);
  const feedback = new FeedbackService(db as unknown as PrismaService, audit, config);
  const staff = new StaffFeedbackService(
    db as unknown as PrismaService,
    audit,
    roles,
    config,
  );
  const userId = randomUUID();
  const supportId = randomUUID();
  const moderatorId = randomUUID();
  const superId = randomUUID();
  const strangerId = randomUUID();
  const ticketIds: string[] = [];

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: userId, openid: `staff-u-${userId}` },
        { id: supportId, openid: `staff-s-${supportId}` },
        { id: moderatorId, openid: `staff-m-${moderatorId}` },
        { id: superId, openid: `staff-x-${superId}` },
        { id: strangerId, openid: `staff-z-${strangerId}` },
      ],
    });
    await db.platformUserRole.createMany({
      data: [
        { userId: supportId, role: 'PLATFORM_SUPPORT', grantedBy: superId },
        { userId: moderatorId, role: 'PLATFORM_MODERATOR', grantedBy: superId },
        { userId: superId, role: 'PLATFORM_SUPER' },
      ],
    });
  });

  afterAll(async () => {
    await db.feedbackAttachment.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await db.feedbackMessage.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await db.feedbackTicket.deleteMany({ where: { id: { in: ticketIds } } });
    await db.auditLog.deleteMany({
      where: {
        actorId: { in: [userId, supportId, moderatorId, superId, strangerId] },
      },
    });
    await db.platformUserRole.deleteMany({
      where: { userId: { in: [supportId, moderatorId, superId, strangerId] } },
    });
    await db.user.deleteMany({
      where: { id: { in: [userId, supportId, moderatorId, superId, strangerId] } },
    });
    await db.$disconnect();
  });

  it('exposes role capabilities and lets SUPER grant/revoke', async () => {
    expect(await roles.listRoles(supportId)).toEqual(['PLATFORM_SUPPORT']);
    expect(await roles.listRoles(strangerId)).toEqual([]);
    await roles.grant(superId, strangerId, 'PLATFORM_SUPPORT', 'req-grant');
    expect(await roles.listRoles(strangerId)).toContain('PLATFORM_SUPPORT');
    await roles.revoke(superId, strangerId, 'PLATFORM_SUPPORT', 'req-revoke');
    expect(await roles.listRoles(strangerId)).toEqual([]);
    await expect(
      roles.grant(supportId, strangerId, 'PLATFORM_SUPPORT', 'req-deny'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('lets SUPPORT claim/reply/note/resolve/close while MODERATOR cannot write feedback', async () => {
    const ticket = await feedback.create(
      userId,
      {
        category: 'BUG',
        subject: '客服处理',
        description: '需要协助',
        contactPhone: '13800138000',
      },
      `staff-${randomUUID().slice(0, 10)}`,
      'req-user-create',
    );
    ticketIds.push(ticket.id);

    await expect(staff.list(strangerId, { page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(staff.claim(moderatorId, ticket.id, 'req-mod-claim')).rejects.toMatchObject({
      status: 403,
    });

    const claimed = await staff.claim(supportId, ticket.id, 'req-claim');
    expect(claimed).toMatchObject({ status: 'IN_PROGRESS', assigneeId: supportId });
    await staff.reply(supportId, ticket.id, { body: '请补充截图' }, 'req-reply');
    await staff.note(supportId, ticket.id, { body: '内部：疑似缓存' }, 'req-note');
    await staff.waitUser(supportId, ticket.id, 'req-wait');
    expect((await staff.detail(supportId, ticket.id, 'req-detail')).contactPhone).toBe(
      '13800138000',
    );
    expect(
      (await staff.detail(supportId, ticket.id, 'req-detail2')).messages.some(
        (m) => m.senderType === 'STAFF_INTERNAL',
      ),
    ).toBe(true);
    expect(
      (await feedback.detail(userId, ticket.id)).messages.every(
        (m) => m.senderType !== 'STAFF_INTERNAL',
      ),
    ).toBe(true);

    await feedback.addMessage(userId, ticket.id, { body: '已补充' }, 'req-user-msg');
    await staff.resolve(supportId, ticket.id, { resolution: '已修复' }, 'req-resolve');
    const closed = await staff.close(supportId, ticket.id, {}, 'req-close');
    expect(closed.status).toBe('CLOSED');
    const reopened = await staff.reopen(supportId, ticket.id, { reason: '复测失败' }, 'req-reopen');
    expect(reopened.status).toBe('OPEN');
  });

  it('allows SUPER feedback write and priority change including P0', async () => {
    const ticket = await feedback.create(
      userId,
      { category: 'OTHER', subject: '建议', description: '加个按钮' },
      `super-${randomUUID().slice(0, 10)}`,
      'req-other',
    );
    ticketIds.push(ticket.id);
    const updated = await staff.setPriority(
      superId,
      ticket.id,
      { priority: 'P0' },
      'req-p0',
    );
    expect(updated.priority).toBe('P0');
    await staff.claim(superId, ticket.id, 'req-super-claim');
    expect((await staff.list(superId, { page: 1, pageSize: 50, status: 'IN_PROGRESS' })).total).toBeGreaterThan(
      0,
    );
  });
});
