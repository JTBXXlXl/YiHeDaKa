import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

describe('filename review provenance migration', () => {
  const db = new PrismaClient();

  afterAll(() => db.$disconnect());

  it('keeps existing rows unverified and can roll back in isolated tables', async () => {
    const up = readFileSync(
      join(
        process.cwd(),
        'prisma/migrations/20261125190000_m8_filename_wechat_passed_at/migration.sql',
      ),
      'utf8',
    );
    const down = readFileSync(
      join(process.cwd(), 'prisma/rollbacks/20261125190000_m8_filename_wechat_passed_at.down.sql'),
      'utf8',
    );
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "upload_sessions" (id integer) ON COMMIT DROP');
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "files" (id integer) ON COMMIT DROP');
      await tx.$executeRawUnsafe('INSERT INTO "upload_sessions" (id) VALUES (1)');
      await tx.$executeRawUnsafe('INSERT INTO "files" (id) VALUES (1)');
      for (const statement of up
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean))
        await tx.$executeRawUnsafe(statement);
      const sessions = await tx.$queryRawUnsafe<Array<{ filename_wechat_passed_at: Date | null }>>(
        'SELECT filename_wechat_passed_at FROM "upload_sessions" WHERE id = 1',
      );
      const files = await tx.$queryRawUnsafe<Array<{ filename_wechat_passed_at: Date | null }>>(
        'SELECT filename_wechat_passed_at FROM "files" WHERE id = 1',
      );
      expect(sessions[0].filename_wechat_passed_at).toBeNull();
      expect(files[0].filename_wechat_passed_at).toBeNull();
      for (const statement of down
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean))
        await tx.$executeRawUnsafe(statement);
      const columns = await tx.$queryRawUnsafe<Array<{ count: bigint }>>(
        `SELECT COUNT(*) AS count FROM pg_attribute
         WHERE attrelid = to_regclass('pg_temp.files') AND attname = 'filename_wechat_passed_at' AND NOT attisdropped`,
      );
      expect(columns[0].count).toBe(0n);
    });
  });
});
