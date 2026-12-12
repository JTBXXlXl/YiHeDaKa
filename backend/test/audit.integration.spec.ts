import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { AuditService } from '../src/infrastructure/audit/audit.service';

describe('M1-BEB-02 audit trace', () => {
  const prisma = new PrismaClient();
  const audit = new AuditService(prisma as never);
  const userId = randomUUID();
  const requestId = `req_${randomUUID()}`;

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.create({ data: { id: userId, openid: `audit_${userId}` } });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { actorId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('persists actor, resource and requestId while redacting sensitive metadata', async () => {
    await prisma.$transaction(async (tx) => {
      await audit.write(
        {
          actorId: userId,
          action: 'TEST_RESOURCE_ACCESS',
          targetType: 'User',
          targetId: userId,
          requestId,
          metadata: { accessToken: 'secret-token', phoneNumber: '13800138000', reasonCode: 'TEST' },
        },
        tx,
      );
    });

    const record = await prisma.auditLog.findFirstOrThrow({ where: { requestId } });
    expect(record.actorId).toBe(userId);
    expect(record.targetId).toBe(userId);
    expect(record.metadata).toEqual({
      accessToken: '[REDACTED]',
      phoneNumber: '[REDACTED]',
      reasonCode: 'TEST',
    });
  });

  it('rolls back an audit entry with the enclosing business transaction', async () => {
    const rollbackRequestId = `req_${randomUUID()}`;
    await expect(
      prisma.$transaction(async (tx) => {
        await audit.write(
          {
            actorId: userId,
            action: 'TEST_ROLLBACK',
            targetType: 'User',
            targetId: userId,
            requestId: rollbackRequestId,
          },
          tx,
        );
        throw new Error('simulate business rollback');
      }),
    ).rejects.toThrow('simulate business rollback');
    await expect(prisma.auditLog.count({ where: { requestId: rollbackRequestId } })).resolves.toBe(
      0,
    );
  });
});
