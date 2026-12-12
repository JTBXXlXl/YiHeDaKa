import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

describe('private content safety drafts', () => {
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const key = randomBytes(32).toString('base64');
  const config = {
    get: (name: string) => (name === 'CONTENT_SAFETY_DRAFT_KEY' ? key : ''),
  } as unknown as ConfigService<EnvironmentVariables, true>;

  it('encrypts a failed snapshot and writes only a draft reference to the inbox transaction', async () => {
    const query = jest
      .fn()
      .mockImplementation((strings: TemplateStringsArray, ...args: unknown[]) => {
        if (strings.join('').includes('INSERT INTO content_safety_drafts'))
          return Promise.resolve([{ id: args[0] }]);
        return Promise.resolve([]);
      });
    const execute = jest.fn().mockResolvedValue(1);
    const tx = { $queryRaw: query, $executeRaw: execute };
    const db = { $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
    const service = new ContentSafetyDraftService(db as unknown as PrismaService, config);
    const id = await service.saveFailure({
      userId: ownerId,
      kind: 'PROFILE_EDIT',
      requestKey: 'profile-1',
      decision: 'RISKY',
      snapshot: { nickname: '仅本人可见的测试内容' },
      noticeKind: 'CONTENT_EDIT_NEEDS_EDIT',
    });
    const insertArgs = ((query.mock.calls as unknown[][])[0] ?? []).slice(1);
    const ciphertext = insertArgs.find(
      (value) => typeof value === 'string' && value.startsWith('v1.'),
    ) as string;
    expect(ciphertext).toBeTruthy();
    expect(ciphertext).not.toContain('仅本人可见');
    expect(execute).toHaveBeenCalledTimes(1);
    expect((execute.mock.calls as unknown[][])[0]).toContain(`CONTENT_DRAFT:${id}`);
  });

  it('uses both owner and expiry in the read query and returns 404 when absent', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new ContentSafetyDraftService(
      { $queryRaw: query } as unknown as PrismaService,
      config,
    );
    await expect(service.detail(otherId, randomUUID())).rejects.toMatchObject({ status: 404 });
    const call = (query.mock.calls as unknown[][])[0] ?? [];
    expect(call).toContain(otherId);
    const sql = (call[0] as TemplateStringsArray).join('');
    expect(sql).toContain('user_id=');
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
  });

  it('rejects a check-in action edit whose draft version has changed', async () => {
    const execute = jest.fn().mockResolvedValue(0);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    const version = new Date('2026-11-26T02:00:00Z');
    await expect(
      service.replaceCheckinAction(ownerId, randomUUID(), randomUUID(), version, {
        operation: 'VOID',
        reason: 'new',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const call = execute.mock.calls[0] as unknown[];
    expect((call[0] as TemplateStringsArray).join('')).toContain('updated_at=');
    expect(call).toContain(version);
  });

  it('fails closed when the encryption key is unavailable', async () => {
    const service = new ContentSafetyDraftService(
      {} as PrismaService,
      { get: () => '' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    await expect(
      service.saveFailure({
        userId: ownerId,
        kind: 'PROFILE_EDIT',
        requestKey: 'x',
        decision: 'UNAVAILABLE',
        snapshot: { content: 'draft' },
        noticeKind: 'CONTENT_ACTION_NEEDS_EDIT',
      }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('edits only an owned, unexpired profile draft without extending its expiry', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    await service.replaceProfile(ownerId, randomUUID(), { nickname: '新昵称' });
    const sql = ((execute.mock.calls as unknown[][])[0]?.[0] as TemplateStringsArray).join('');
    expect(sql).toContain('user_id=');
    expect(sql).toContain("kind='PROFILE_EDIT'");
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
    expect(sql).not.toContain('SET expires_at');
  });

  it('edits only a matching group draft without extending its expiry', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    const groupId = randomUUID();
    await service.replaceGroup(ownerId, randomUUID(), groupId, { name: '新圈名' });
    const call = (execute.mock.calls as unknown[][])[0] ?? [];
    const sql = (call[0] as TemplateStringsArray).join('');
    expect(call).toContain(ownerId);
    expect(call).toContain(groupId);
    expect(sql).toContain("kind='GROUP_EDIT'");
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
    expect(sql).not.toContain('SET expires_at');
  });

  it('edits only an owned group creation draft', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    await service.replaceGroupCreate(ownerId, randomUUID(), { name: '新圈子' });
    const sql = ((execute.mock.calls as unknown[][])[0]?.[0] as TemplateStringsArray).join('');
    expect(sql).toContain("kind='GROUP_EDIT'");
    expect(sql).toContain('target_id IS NULL');
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
  });

  it('edits only a matching plan edit draft without extending its expiry', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    const planId = randomUUID();
    await service.replacePlanEdit(ownerId, randomUUID(), planId, { name: '新计划' });
    const call = (execute.mock.calls as unknown[][])[0] ?? [];
    const sql = (call[0] as TemplateStringsArray).join('');
    expect(call).toContain(ownerId);
    expect(call).toContain(planId);
    expect(sql).toContain("kind='PLAN_EDIT'");
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
    expect(sql).not.toContain('SET expires_at');
  });

  it('edits only an owned plan creation draft', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    const service = new ContentSafetyDraftService(
      { $executeRaw: execute } as unknown as PrismaService,
      config,
    );
    await service.replacePlanCreate(ownerId, randomUUID(), {
      groupId: randomUUID(),
      name: '新计划',
    });
    const sql = ((execute.mock.calls as unknown[][])[0]?.[0] as TemplateStringsArray).join('');
    expect(sql).toContain("kind='PLAN_EDIT'");
    expect(sql).toContain('target_id IS NULL');
    expect(sql).toContain('expires_at>CURRENT_TIMESTAMP');
    expect(sql).not.toContain('SET expires_at');
  });

  it('rejects oversized draft snapshots with 409', async () => {
    const service = new ContentSafetyDraftService({} as PrismaService, config);
    await expect(
      service.saveFailure({
        userId: ownerId,
        kind: 'PROFILE_EDIT',
        requestKey: 'profile-oversize',
        decision: 'RISKY',
        snapshot: { bio: 'x'.repeat(9000) },
        noticeKind: 'CONTENT_EDIT_NEEDS_EDIT',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rejects invalid draft request keys with 409', async () => {
    const service = new ContentSafetyDraftService({} as PrismaService, config);
    await expect(
      service.saveFailure({
        userId: ownerId,
        kind: 'PROFILE_EDIT',
        requestKey: 'bad key!',
        decision: 'RISKY',
        snapshot: { nickname: 'ok' },
        noticeKind: 'CONTENT_EDIT_NEEDS_EDIT',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rejects invalid list pagination bounds with 409', async () => {
    const service = new ContentSafetyDraftService({} as PrismaService, config);
    await expect(service.list(ownerId, 0, 20)).rejects.toMatchObject({ status: 409 });
    await expect(service.list(ownerId, 1, 101)).rejects.toMatchObject({ status: 409 });
  });

  it('fails closed when draft ciphertext cannot be decrypted', async () => {
    const draftId = randomUUID();
    const query = jest.fn().mockResolvedValue([
      {
        id: draftId,
        kind: 'PROFILE_EDIT',
        targetId: ownerId,
        requestKey: 'profile-1',
        decision: 'RISKY',
        ciphertext: 'v1.bad.tag.ciphertext',
        createdAt: new Date(),
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);
    const service = new ContentSafetyDraftService(
      { $queryRaw: query } as unknown as PrismaService,
      config,
    );
    await expect(service.detail(ownerId, draftId)).rejects.toMatchObject({ status: 503 });
  });

  it('decrypts drafts encrypted with the previous rotation key', async () => {
    const previousKey = randomBytes(32).toString('base64');
    const currentKey = randomBytes(32).toString('base64');
    let ciphertext = '';
    const insertQuery = jest
      .fn()
      .mockImplementation((strings: TemplateStringsArray, ...args: unknown[]) => {
        if (strings.join('').includes('INSERT INTO content_safety_drafts')) {
          ciphertext = args.find(
            (value) => typeof value === 'string' && String(value).startsWith('v1.'),
          ) as string;
          return Promise.resolve([{ id: args[0] }]);
        }
        return Promise.resolve([]);
      });
    const writer = new ContentSafetyDraftService(
      {
        $transaction: (fn: (client: { $queryRaw: typeof insertQuery; $executeRaw: jest.Mock }) => Promise<unknown>) =>
          fn({ $queryRaw: insertQuery, $executeRaw: jest.fn().mockResolvedValue(1) }),
      } as unknown as PrismaService,
      {
        get: (name: string) => (name === 'CONTENT_SAFETY_DRAFT_KEY' ? previousKey : ''),
      } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    const draftId = await writer.saveFailure({
      userId: ownerId,
      kind: 'PROFILE_EDIT',
      requestKey: 'profile-rotate',
      decision: 'RISKY',
      snapshot: { nickname: '轮换前昵称' },
      noticeKind: 'CONTENT_EDIT_NEEDS_EDIT',
    });
    expect(ciphertext).toMatch(/^v1\./);

    const reader = new ContentSafetyDraftService(
      {
        $queryRaw: jest.fn().mockResolvedValue([
          {
            id: draftId,
            kind: 'PROFILE_EDIT',
            targetId: ownerId,
            requestKey: 'profile-rotate',
            decision: 'RISKY',
            ciphertext,
            createdAt: new Date(),
            updatedAt: new Date(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        ]),
      } as unknown as PrismaService,
      {
        get: (name: string) =>
          name === 'CONTENT_SAFETY_DRAFT_KEY'
            ? currentKey
            : name === 'CONTENT_SAFETY_DRAFT_KEY_PREVIOUS'
              ? previousKey
              : '',
      } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    await expect(reader.detail(ownerId, draftId)).resolves.toMatchObject({
      snapshot: { nickname: '轮换前昵称' },
    });
  });
});
