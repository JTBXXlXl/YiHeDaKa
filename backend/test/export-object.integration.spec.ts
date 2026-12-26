import { isFullJestDatabase } from './helpers/isolated-test-target';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { SummaryService } from '../src/modules/statistics/summary.service';
import { ExportService } from '../src/modules/export/export.service';
import { ExportObjectService } from '../src/modules/export/export-object.service';
import { ExportWorker } from '../src/modules/export/export.worker';
import { ExportSourceService } from '../src/modules/export/export-source.service';
import { ExportField, ExportType } from '../src/modules/export/export.dto';

describe('durable export upload intents and safe reclamation', () => {
  jest.setTimeout(30_000);
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const ownerId = randomUUID(),
    activityId = randomUUID();
  const root = `tmp/export-reaper-${randomUUID()}`;
  let connected = false;
  const storage = new StorageGateway({
    get: (key: string) => (key === 'COS_MODE' ? 'local' : key === 'LOCAL_STORAGE_ROOT' ? root : ''),
  } as ConfigService<EnvironmentVariables, true>);
  const audit = new AuditService(client);
  const summary = new SummaryService(client, audit);
  const exports = new ExportService(client, summary, storage, audit, {
    add: () => Promise.resolve({}),
  } as unknown as Queue);
  const objects = new ExportObjectService(client, storage);
  const worker = new ExportWorker(
    client,
    summary,
    storage,
    exports,
    audit,
    new ExportSourceService(client, summary),
  );
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? 'http://invalid');
    if (
      !isFullJestDatabase(url) &&
      (process.env.EASYHE_P0_ISOLATED !== '1' ||
        url.hostname !== '127.0.0.1' ||
        url.pathname !== '/easyhe_qa')
    )
      throw new Error('Requires isolated easyhe_qa database');
    await db.$connect();
    connected = true;
    await db.user.create({ data: { id: ownerId, openid: `reaper-${ownerId}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        title: 'reaper fixture',
        type: 'CHECKIN',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-01T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: {
            userId: ownerId,
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-01T00:00:00Z'),
          },
        },
      },
    });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (connected) {
      await db.auditLog.deleteMany({ where: { actorId: ownerId } });
      await db.exportJob.deleteMany({ where: { creatorId: ownerId } });
      await db.activityMember.deleteMany({ where: { activityId } });
      await db.activityRule.deleteMany({ where: { activityId } });
      await db.activity.deleteMany({ where: { id: activityId } });
      await db.user.deleteMany({ where: { id: ownerId } });
    }
    await db.$disconnect();
    const target = resolve(root);
    if (!target.startsWith(`${resolve('tmp')}${process.platform === 'win32' ? '\\' : '/'}`))
      throw new Error('Unexpected fixture storage path');
    await rm(target, { recursive: true, force: true });
  });
  async function job() {
    const task = await exports.create(
      ownerId,
      {
        activityId,
        exportType: ExportType.MEMBER,
        from: '2026-11-15',
        to: '2026-11-15',
        fields: [ExportField.NICKNAME],
      },
      `reaper-${randomUUID()}`,
      'qa-reaper',
    );
    await db.exportJob.update({ where: { id: task.id }, data: { status: 'PROCESSING' } });
    return task;
  }
  async function upload(jobId: string) {
    const intent = (await objects.begin(jobId))!;
    const bytes = Buffer.from('private test object');
    await storage.putLocal(intent.objectKey, {
      bytes,
      sizeBytes: bytes.length,
      mimeType: 'application/octet-stream',
    });
    return intent;
  }
  async function due(id: string) {
    await db.exportObject.update({
      where: { id },
      data: {
        leaseUntil: new Date(0),
        nextCleanupAt: new Date(0),
      },
    });
  }

  it('persists an exact object key before any bytes are uploaded', async () => {
    const task = await job(),
      intent = (await objects.begin(task.id))!;
    expect(await db.exportObject.findUnique({ where: { id: intent.id } })).toMatchObject({
      jobId: task.id,
      state: 'UPLOADING',
      objectKey: `exports/${task.id}/${intent.id}.xlsx`,
    });
    expect(await storage.head(intent.objectKey)).toBeNull();
    await objects.abandon(intent.id);
  });

  it('renews and protects an in-flight upload even after task cancellation', async () => {
    const task = await job(),
      intent = await upload(task.id);
    const shortLease = new Date(Date.now() + 15_000);
    await db.exportObject.update({ where: { id: intent.id }, data: { leaseUntil: shortLease } });
    const stop = objects.keepAlive(intent.id);
    try {
      await exports.cancel(ownerId, task.id, 'qa-cancel-live-upload');
      expect(await objects.clean(intent.id)).toBe(false);
      await new Promise((done) => setTimeout(done, 10_500));
      const renewed = await db.exportObject.findUniqueOrThrow({ where: { id: intent.id } });
      expect(renewed.leaseUntil.getTime()).toBeGreaterThan(shortLease.getTime());
      await objects.reconcile();
      expect(await storage.head(intent.objectKey)).not.toBeNull();
    } finally {
      await stop();
    }
    await objects.abandon(intent.id);
    expect(await storage.head(intent.objectKey)).toBeNull();
  });

  it('never deletes the referenced winner even with stale cleanup metadata', async () => {
    const task = await job(),
      intent = await upload(task.id);
    await db.exportJob.update({
      where: { id: task.id },
      data: { status: 'SUCCEEDED', progress: 100, objectKey: intent.objectKey },
    });
    await db.exportObject.update({ where: { id: intent.id }, data: { state: 'CLEANUP_PENDING' } });
    await due(intent.id);
    expect(await objects.clean(intent.id)).toBe(false);
    expect(await storage.head(intent.objectKey)).not.toBeNull();
  });

  it('fences a reclaimed attempt against both renewal and late publication', async () => {
    const task = await job(),
      intent = await upload(task.id);
    await due(intent.id);
    expect(await objects.clean(intent.id)).toBe(true);
    expect(await objects.renew(intent.id)).toBe(false);
    const published = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM export_jobs WHERE id = ${task.id}::uuid FOR UPDATE`;
      return objects.publish(tx, intent.id);
    });
    expect(published).toBe(false);
    expect((await db.exportJob.findUniqueOrThrow({ where: { id: task.id } })).objectKey).toBeNull();
  });

  it('retains failed deletion intents and reclaims late writes using tombstones', async () => {
    const task = await job(),
      intent = await upload(task.id);
    const remove = jest
      .spyOn(storage, 'delete')
      .mockRejectedValueOnce(new Error('injected storage outage'));
    await objects.abandon(intent.id);
    const failed = await db.exportObject.findUniqueOrThrow({ where: { id: intent.id } });
    expect(failed.state).toBe('CLEANUP_PENDING');
    expect(failed.lastErrorCode).toBe('Error');
    expect(await storage.head(intent.objectKey)).not.toBeNull();
    remove.mockRestore();
    await due(intent.id);
    await objects.reconcile();
    expect(await storage.head(intent.objectKey)).toBeNull();
    expect(
      (await db.exportObject.findUniqueOrThrow({ where: { id: intent.id } })).lastDeletedAt,
    ).not.toBeNull();
    const bytes = Buffer.from('late remote completion fixture');
    await storage.putLocal(intent.objectKey, {
      bytes,
      sizeBytes: bytes.length,
      mimeType: 'application/octet-stream',
    });
    await due(intent.id);
    await objects.reconcile();
    expect(await storage.head(intent.objectKey)).toBeNull();
    expect(
      (await db.exportObject.findUniqueOrThrow({ where: { id: intent.id } })).cleanupCount,
    ).toBe(3);
  });

  it('serializes two reapers while a different attempt publishes successfully', async () => {
    const task = await job(),
      old = await upload(task.id),
      winner = await upload(task.id);
    await due(old.id);
    const results = await Promise.all([
      objects.clean(old.id),
      objects.clean(old.id),
      db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM export_jobs WHERE id = ${task.id}::uuid FOR UPDATE`;
        expect(await objects.publish(tx, winner.id)).toBe(true);
        await tx.exportJob.update({
          where: { id: task.id },
          data: { status: 'SUCCEEDED', objectKey: winner.objectKey, progress: 100 },
        });
        return null;
      }),
    ]);
    expect(results.filter((value) => value === true)).toHaveLength(1);
    expect(await storage.head(old.objectKey)).toBeNull();
    expect(await storage.head(winner.objectKey)).not.toBeNull();
  });

  it('retries instead of completing a PROCESSING job after its upload lease expires', async () => {
    const task = await job();
    const put = storage.putExport.bind(storage);
    const spy = jest
      .spyOn(storage, 'putExport')
      .mockImplementation(async (id, source, attemptId) => {
        const key = await put(id, source, attemptId);
        await db.exportObject.update({
          where: { id: attemptId! },
          data: { leaseUntil: new Date(0) },
        });
        return key;
      });
    try {
      await expect(
        worker.process({ name: 'export', data: { id: task.id } } as Job<{ id?: string }>),
      ).rejects.toThrow('EXPORT_UPLOAD_LEASE_LOST');
    } finally {
      spy.mockRestore();
    }
    expect((await db.exportJob.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
      'PROCESSING',
    );
    await worker.process({ name: 'export', data: { id: task.id } } as Job<{ id?: string }>);
    const done = await db.exportJob.findUniqueOrThrow({ where: { id: task.id } });
    expect(done.status).toBe('SUCCEEDED');
    expect(await storage.head(done.objectKey!)).not.toBeNull();
  });
});
