import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { redactSensitiveData } from '../src/common/logging/redaction';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { presentLocation, type LocationSnapshot } from '../src/modules/location/location.policy';

/**
 * M8-BE-02 cross-cutting smoke: location presentation, audit/log redaction, short-URL TTL.
 * Phone bind/export/IDOR deeper suites remain in their dedicated specs; see integrate:m8-be-02.
 */
describe('M8-BE-02 sensitive data smoke', () => {
  const db = new PrismaClient();
  const audit = new AuditService(db as unknown as PrismaService);
  const actorId = randomUUID();
  const targetId = randomUUID();

  beforeAll(async () => {
    await db.$connect();
    await db.user.create({ data: { id: actorId, openid: `m8-sens-${actorId}` } });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await db.$disconnect();
  });

  it('redacts member location to name/source/time without coordinate keys', () => {
    const snapshot: LocationSnapshot = {
      latitude: 31.230416,
      longitude: 121.473701,
      name: '人民广场',
      address: '上海市黄浦区',
      source: 'CHOOSE_LOCATION',
      accuracyMeters: 12,
      capturedAt: new Date('2026-11-19T08:00:00.000Z'),
    };
    const memberView = presentLocation(snapshot, {
      isOwner: false,
      isActivityOwner: false,
      canViewSubmission: true,
    });
    expect(memberView).toEqual({
      name: '人民广场',
      source: 'CHOOSE_LOCATION',
      capturedAt: '2026-11-19T08:00:00.000Z',
    });
    expect(memberView).not.toHaveProperty('latitude');
    expect(memberView).not.toHaveProperty('longitude');
    expect(memberView).not.toHaveProperty('address');
    expect(memberView).not.toHaveProperty('accuracyMeters');

    const ownerView = presentLocation(snapshot, {
      isOwner: true,
      isActivityOwner: false,
      canViewSubmission: true,
    });
    expect(ownerView).toMatchObject({
      latitude: 31.230416,
      longitude: 121.473701,
      address: '上海市黄浦区',
    });
  });

  it('persists audit metadata with phone/coords/tokens redacted', async () => {
    await audit.write({
      actorId,
      action: 'M8_SENSITIVE_SMOKE',
      targetType: 'Smoke',
      targetId,
      requestId: `req-${randomUUID()}`,
      metadata: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
        cookie: 'session=abc',
        phoneNumber: '13800138000',
        latitude: 31.23,
        longitude: 121.47,
        note: '联系 13912345678',
        safe: 'ok',
      },
    });
    const row = await db.auditLog.findFirstOrThrow({
      where: { actorId, action: 'M8_SENSITIVE_SMOKE' },
    });
    const metadata = row.metadata as Record<string, unknown>;
    expect(metadata.authorization).toBe('[REDACTED]');
    expect(metadata.cookie).toBe('[REDACTED]');
    expect(metadata.phoneNumber).toBe('[REDACTED]');
    expect(metadata.latitude).toBe('[REDACTED]');
    expect(metadata.longitude).toBe('[REDACTED]');
    expect(metadata.note).toBe('联系 139****5678');
    expect(metadata.safe).toBe('ok');
    expect(JSON.stringify(metadata)).not.toContain('13800138000');
    expect(JSON.stringify(metadata)).not.toContain('31.23');
  });

  it('redacts in-memory log payloads for auth headers and phones', () => {
    expect(
      redactSensitiveData({
        authorization: 'Bearer secret-token',
        cookie: 'a=b',
        nested: { refreshToken: 'r', latitude: 1, longitude: 2 },
      }),
    ).toEqual({
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
      nested: { refreshToken: '[REDACTED]', latitude: '[REDACTED]', longitude: '[REDACTED]' },
    });
  });

  it('proves local file access grants expire after 60 seconds', async () => {
    const storageRoot = `storage/test-m8-be02-${randomUUID()}`;
    const config = {
      get: (key: string) =>
        key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? storageRoot : '',
    } as ConfigService<EnvironmentVariables, true>;
    const gateway = new StorageGateway(config);
    const bytes = Buffer.from('m8-be02');
    const key = `uploads/${randomUUID()}/${randomUUID()}/${randomUUID()}.bin`;
    try {
      await gateway.putLocal(key, {
        bytes,
        sizeBytes: bytes.length,
        mimeType: 'application/octet-stream',
      });
      jest.useFakeTimers();
      const grant = gateway.accessUrl(key, 'file-m8', 'PREVIEW', 'application/octet-stream');
      const token = new URL(grant.url, 'http://localhost').searchParams.get('token');
      expect(token).toBeTruthy();
      expect(await gateway.readLocal('file-m8', token!)).toMatchObject({ bytes });
      jest.advanceTimersByTime(60_001);
      expect(await gateway.readLocal('file-m8', token!)).toBeNull();
    } finally {
      jest.useRealTimers();
      const target = resolve(process.cwd(), storageRoot);
      if (relative(resolve(process.cwd(), 'storage'), target).startsWith('test-m8-be02-'))
        await rm(target, { recursive: true, force: true });
    }
  });
});
