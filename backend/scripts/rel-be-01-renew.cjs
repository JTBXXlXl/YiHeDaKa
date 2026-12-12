/** Renew the isolated load-test fixture using normal 15-minute access expiry. */
const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

const input = process.env.EASYHE_REL_BE_01_FIXTURE;
const output = process.env.EASYHE_REL_BE_01_FIXTURE_OUT;
if (
  !input ||
  !output ||
  !process.env.AUTH_TOKEN_PEPPER ||
  !process.env.DATABASE_URL?.includes('/easyhe_rel_be_01?')
)
  throw new Error('Isolated staging fixture, output, pepper and database are required');
const relative = path.relative(process.cwd(), path.resolve(output));
if (!path.isAbsolute(relative) && !relative.startsWith('..'))
  throw new Error('Fixture output must be outside the repository');
if (fs.existsSync(output)) throw new Error('Refusing to overwrite an existing fixture');
const fixture = JSON.parse(fs.readFileSync(input, 'utf8'));
if (fixture.users?.length !== 2000) throw new Error('Expected 2000 fixture users');
if (process.env.EASYHE_REL_BE_01_BASE_URL) {
  const base = new URL(process.env.EASYHE_REL_BE_01_BASE_URL);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
    throw new Error('HTTPS is required outside localhost');
  fixture.baseUrl = base.origin;
}
const hash = (token) =>
  createHmac('sha256', process.env.AUTH_TOKEN_PEPPER).update(token).digest('hex');
const db = new PrismaClient();

async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (name !== 'easyhe_rel_be_01') throw new Error('Refusing non-staging database');
  const existing = await db.authSession.findMany({ select: { id: true, userId: true } });
  const byUser = new Map(existing.map((row) => [row.userId, row.id]));
  if (existing.length !== 2000 || fixture.users.some((user) => !byUser.has(user.id)))
    throw new Error('Fixture users and staging sessions do not match');
  const now = Date.now();
  const updates = fixture.users.map((user) => {
    const id = byUser.get(user.id);
    const token = `${id}.${randomBytes(32).toString('base64url')}`;
    const refresh = `${id}.${randomBytes(32).toString('base64url')}`;
    user.token = token;
    return {
      id,
      accessTokenHash: hash(token),
      refreshTokenHash: hash(refresh),
      accessExpiresAt: new Date(now + 15 * 60_000),
      refreshExpiresAt: new Date(now + 30 * 86_400_000),
    };
  });
  for (let i = 0; i < updates.length; i += 100) {
    await db.$transaction(
      updates.slice(i, i + 100).map((row) =>
        db.authSession.update({
          where: { id: row.id },
          data: {
            accessTokenHash: row.accessTokenHash,
            refreshTokenHash: row.refreshTokenHash,
            accessExpiresAt: row.accessExpiresAt,
            refreshExpiresAt: row.refreshExpiresAt,
          },
        }),
      ),
      { timeout: 30_000 },
    );
  }
  fs.writeFileSync(output, JSON.stringify(fixture), { flag: 'wx', mode: 0o600 });
  console.log(
    JSON.stringify({
      database: name,
      users: updates.length,
      accessExpiresAt: updates[0].accessExpiresAt.toISOString(),
      fixturePath: output,
    }),
  );
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
