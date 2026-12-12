/** Verify staging fixture credentials and isolated workload facts without printing secrets. */
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const { PrismaClient } = require('@prisma/client');

const fixturePath = process.env.EASYHE_REL_BE_01_FIXTURE;
if (!fixturePath || !process.env.AUTH_TOKEN_PEPPER) throw new Error('Fixture and pepper required');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const db = new PrismaClient();
async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (name !== 'easyhe_rel_be_01') throw new Error('Refusing non-staging database');
  const sessions = await db.authSession.findMany({ include: { user: true } });
  const byId = new Map(sessions.map((session) => [session.userId, session]));
  const now = new Date();
  let valid = 0;
  for (const user of fixture.users) {
    const session = byId.get(user.id);
    const hash = createHmac('sha256', process.env.AUTH_TOKEN_PEPPER)
      .update(user.token)
      .digest('hex');
    if (
      session &&
      session.user.status === 'ACTIVE' &&
      !session.revokedAt &&
      session.accessExpiresAt > now &&
      session.accessTokenHash === hash &&
      user.token.startsWith(`${session.id}.`)
    )
      valid++;
  }
  const [memberships, checkins, signins, outbox, processed, deadLetters] = await Promise.all([
    db.activityMember.count(),
    db.checkinSubmission.count(),
    db.signinRecord.count(),
    db.outboxEvent.count(),
    db.processedEvent.count(),
    db.outboxEvent.count({ where: { status: 'DEAD_LETTER' } }),
  ]);
  const result = {
    database: name,
    fixtureUsers: fixture.users.length,
    validUnexpiredSessions: valid,
    memberships,
    checkins,
    signins,
    outbox,
    processed,
    deadLetters,
  };
  console.log(JSON.stringify(result));
  if (valid !== 2000 || memberships !== 4000 || deadLetters > 0) process.exitCode = 1;
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
