import 'dotenv/config';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { AppException } from '../src/common/errors/app.exception';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { PhoneBindingService } from '../src/modules/phone-binding/phone-binding.service';
import { PhoneUnbindPolicyService } from '../src/modules/phone-binding/phone-unbind-policy.service';
import { WechatPhoneService } from '../src/modules/phone-binding/wechat-phone.service';

describe('M1-BEA-04 phone binding integration', () => {
  const prisma = new PrismaClient();
  const pepper = 'phone-test-pepper-at-least-thirty-two-characters';
  const tokenPepper = 'token-test-pepper-at-least-thirty-two-characters';
  const encryptionKey = randomBytes(32).toString('base64');
  const phone = { countryCode: '86', purePhoneNumber: '13800138000' };
  const exchange = jest.fn(() => Promise.resolve(phone));
  const blockers = jest.fn(() => Promise.resolve([] as string[]));
  const secrets: Record<string, string> = {
    PHONE_HASH_PEPPER: pepper,
    AUTH_TOKEN_PEPPER: tokenPepper,
    PHONE_ENCRYPTION_KEY: encryptionKey,
  };
  const config = {
    get: (key: keyof EnvironmentVariables) => secrets[key] ?? '',
  } as unknown as ConfigService<EnvironmentVariables, true>;
  const client = prisma as unknown as PrismaService;
  const service = new PhoneBindingService(
    client,
    config,
    { exchange } as unknown as WechatPhoneService,
    { blockingReasons: blockers } as unknown as PhoneUnbindPolicyService,
    new AuditService(client),
    new OutboxService(client),
  );
  const userIds: string[] = [];
  const codes: string[] = [];

  beforeAll(() => prisma.$connect());

  afterAll(async () => {
    const bindings = await prisma.userPhoneBinding.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const bindingIds = bindings.map(({ id }) => id);
    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: bindingIds } },
      select: { id: true },
    });
    await prisma.processedEvent.deleteMany({
      where: { eventId: { in: events.map(({ id }) => id) } },
    });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: bindingIds } } });
    await prisma.phoneBindingAuditLog.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.userPhoneBinding.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wechatPhoneCode.deleteMany({ where: { codeHash: { in: codes } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('binds, masks, encrypts, audits, emits and rejects code replay', async () => {
    const user = await createUser();
    const code = nextCode();
    const result = await service.bind(user.id, code.raw, 'req_phone_bind');
    expect(result).toMatchObject({ bound: true, maskedPhone: '+86 138****8000' });
    const stored = await prisma.userPhoneBinding.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.phoneCiphertext).not.toContain(phone.purePhoneNumber);
    expect(stored.phoneHash).not.toContain(phone.purePhoneNumber);
    expect(
      await prisma.phoneBindingAuditLog.count({ where: { userId: user.id, action: 'BIND' } }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: stored.id, eventType: 'User.PhoneBound' },
      }),
    ).toBe(1);
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: stored.id } });
    expect(JSON.stringify(event.payload)).not.toContain(phone.purePhoneNumber);
    await expect(service.bind(user.id, code.raw, 'req_replay')).rejects.toMatchObject({
      code: 'WECHAT_PHONE_CODE_INVALID',
    });
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('replaces without overwriting history and unbinds with audit history', async () => {
    const user = await createUser();
    exchange.mockResolvedValueOnce({ countryCode: '86', purePhoneNumber: '13900139000' });
    await service.bind(user.id, nextCode().raw, 'req_initial');
    exchange.mockResolvedValueOnce({ countryCode: '86', purePhoneNumber: '13700137000' });
    const replaced = await service.replace(user.id, nextCode().raw, 'req_replace', '更换常用号码');
    expect(replaced.maskedPhone).toBe('+86 137****7000');
    const history = await prisma.userPhoneBinding.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map(({ status }) => status)).toEqual(['REPLACED', 'ACTIVE']);
    await service.unbind(user.id, 'req_unbind', '不再使用');
    expect((await service.get(user.id)).bound).toBe(false);
    expect(
      (
        await prisma.phoneBindingAuditLog.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map(({ action }) => action),
    ).toEqual(['BIND', 'REPLACE', 'UNBIND']);
  });

  it('prevents cross-account takeover and honors unbind policy', async () => {
    const first = await createUser();
    const second = await createUser();
    exchange.mockResolvedValueOnce({ countryCode: '86', purePhoneNumber: '13600136000' });
    await service.bind(first.id, nextCode().raw, 'req_first');
    exchange.mockResolvedValueOnce({ countryCode: '86', purePhoneNumber: '13600136000' });
    await expect(service.bind(second.id, nextCode().raw, 'req_second')).rejects.toMatchObject({
      code: 'PHONE_BOUND_TO_ANOTHER_ACCOUNT',
    });
    blockers.mockResolvedValueOnce(['GROUP_OWNER']);
    await expect(service.unbind(first.id, 'req_blocked')).rejects.toMatchObject({
      code: 'PHONE_UNBIND_BLOCKED',
      details: { reasons: ['GROUP_OWNER'] },
    } satisfies Partial<AppException>);
    expect((await service.get(first.id)).bound).toBe(true);
  });

  async function createUser() {
    const user = await prisma.user.create({
      data: { openid: `phone_${randomUUID().replace(/-/g, '')}` },
    });
    userIds.push(user.id);
    return user;
  }

  function nextCode(): { raw: string; hash: string } {
    const raw = `phone_code_${randomUUID().replace(/-/g, '')}`;
    const hash = createHmac('sha256', tokenPepper).update(raw).digest('hex');
    codes.push(hash);
    return { raw, hash };
  }
});
