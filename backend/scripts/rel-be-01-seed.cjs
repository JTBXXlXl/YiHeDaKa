/** Seed only the isolated REL-BE-01 database. Never run against another database. */
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

const out =
  process.env.EASYHE_REL_BE_01_FIXTURE_OUT ||
  path.join(os.tmpdir(), 'easyhe-rel-be-01-20261123.fixture.json');
const relative = path.relative(process.cwd(), path.resolve(out));
if (
  (!path.isAbsolute(relative) && !relative.startsWith('..')) ||
  !process.env.DATABASE_URL?.includes('/easyhe_rel_be_01?')
)
  throw new Error('Seed requires the isolated database and an output outside the repository');
if (!process.env.AUTH_TOKEN_PEPPER || process.env.AUTH_TOKEN_PEPPER.length < 32)
  throw new Error('AUTH_TOKEN_PEPPER is required');
const db = new PrismaClient();
const count = 2000;
const runId = randomUUID();
const now = new Date();
const users = Array.from({ length: count }, (_, i) => ({
  id: randomUUID(),
  openid: `relbe01-${runId}-${i}`,
  nickname: `测试用户${i}`,
}));
const digest = (value) =>
  createHmac('sha256', process.env.AUTH_TOKEN_PEPPER).update(value).digest('hex');

async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (name !== 'easyhe_rel_be_01') throw new Error('Refusing to seed non-staging database');
  if (await db.user.count()) throw new Error('Staging database is not empty');
  for (let i = 0; i < count; i += 250) await db.user.createMany({ data: users.slice(i, i + 250) });

  const checkinActivityId = randomUUID();
  const signinActivityId = randomUUID();
  const signinSessionId = randomUUID();
  const ownerId = users[0].id;
  await db.activity.create({
    data: {
      id: checkinActivityId,
      ownerId,
      type: 'CHECKIN',
      title: 'REL-BE-01 测试打卡',
      status: 'PUBLISHED',
      startAt: new Date(now.getTime() - 86_400_000),
      endAt: new Date(now.getTime() + 86_400_000),
      rule: {
        create: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 10,
          allowViewOthers: true,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: false, required: false, maxCount: 9 },
            file: { enabled: false, required: false, maxCount: 5 },
            location: { enabled: true, required: false, maxCount: 1 },
            minimumContentTypes: 1,
          },
        },
      },
    },
  });
  await db.activity.create({
    data: {
      id: signinActivityId,
      ownerId,
      type: 'SIGNIN',
      title: 'REL-BE-01 测试签到',
      status: 'PUBLISHED',
      startAt: new Date(now.getTime() - 86_400_000),
      endAt: new Date(now.getTime() + 86_400_000),
    },
  });
  for (let i = 0; i < count; i += 250) {
    const slice = users.slice(i, i + 250);
    await db.activityMember.createMany({
      data: slice.map((u) => ({
        activityId: checkinActivityId,
        userId: u.id,
        role: u.id === ownerId ? 'OWNER' : 'PARTICIPANT',
      })),
    });
    await db.activityMember.createMany({
      data: slice.map((u) => ({
        activityId: signinActivityId,
        userId: u.id,
        role: u.id === ownerId ? 'OWNER' : 'PARTICIPANT',
      })),
    });
  }
  await db.checkinSession.create({
    data: {
      id: signinSessionId,
      activityId: signinActivityId,
      title: 'REL-BE-01 测试场次',
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 3_600_000),
      creationKey: `relbe01-${runId}`,
      creationHash: randomBytes(32).toString('hex'),
      createdBy: ownerId,
    },
  });

  const fixtureUsers = [];
  const sessions = [];
  for (const user of users) {
    const sessionId = randomUUID();
    const token = `${sessionId}.${randomBytes(32).toString('base64url')}`;
    const refresh = `${sessionId}.${randomBytes(32).toString('base64url')}`;
    sessions.push({
      id: sessionId,
      userId: user.id,
      accessTokenHash: digest(token),
      refreshTokenHash: digest(refresh),
      accessExpiresAt: new Date(Date.now() + 15 * 60_000),
      refreshExpiresAt: new Date(Date.now() + 30 * 86_400_000),
    });
    fixtureUsers.push({ id: user.id, token, vars: { checkinActivityId, signinSessionId } });
  }
  for (let i = 0; i < count; i += 250)
    await db.authSession.createMany({ data: sessions.slice(i, i + 250) });

  const fixture = {
    baseUrl: 'http://127.0.0.1:3301',
    users: fixtureUsers,
    scenarios: [
      {
        name: 'feed',
        weight: 7,
        path: '/api/v1/activities/{{checkinActivityId}}/checkins/feed?page=1&pageSize=20',
      },
      {
        name: 'checkin',
        weight: 2,
        method: 'POST',
        path: '/api/v1/checkins',
        idempotent: true,
        body: { activityId: '{{checkinActivityId}}', title: '测试打卡', text: '隔离环境测试内容' },
      },
      {
        name: 'signin',
        weight: 1,
        method: 'POST',
        path: '/api/v1/checkin-sessions/{{signinSessionId}}/signin',
        idempotent: true,
      },
    ],
    stages: [
      { seconds: 10, rps: 10 },
      { seconds: 20, rps: 50 },
    ],
    maxInFlight: 2000,
  };
  fs.writeFileSync(out, JSON.stringify(fixture), { flag: 'wx', mode: 0o600 });
  console.log(
    JSON.stringify({
      database: name,
      users: count,
      sessions: sessions.length,
      checkinActivityId,
      signinActivityId,
      signinSessionId,
      fixturePath: out,
      accessExpiresAt: sessions[0].accessExpiresAt.toISOString(),
    }),
  );
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
