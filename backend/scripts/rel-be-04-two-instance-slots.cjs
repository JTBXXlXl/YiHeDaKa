/** Two-API isolated staging probe: fill eight slow streams, reject the ninth. */
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { PrismaClient } = require('@prisma/client');

const fixturePath = process.env.EASYHE_REL_BE_01_FIXTURE;
const hosts = (process.env.EASYHE_REL_BE_04_HOSTS || '').split(',');
if (!fixturePath || hosts.length !== 2 || !process.env.DATABASE_URL?.includes('/easyhe_rel_be_01?'))
  throw new Error('Isolated fixture, two hosts and staging DATABASE_URL required');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
if (hosts.some((host) => !/^127\.0\.0\.1:\d{2,5}$/.test(host)) || fixture.users?.length < 320)
  throw new Error('Only two explicit localhost API hosts and 320 users are allowed');
const db = new PrismaClient();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sessions = [];
let release;
const gate = new Promise((resolve) => {
  release = resolve;
});
async function request(host, path, user, method = 'POST', body) {
  return fetch(`http://${host}/api/v1/uploads/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${user.token}`,
      ...(body ? { 'content-type': 'application/json', 'idempotency-key': randomUUID() } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function create(index) {
  const user = fixture.users[300 + index];
  const host = hosts[index % 2];
  const response = await request(host, 'sessions', user, 'POST', {
    activityId: user.vars.checkinActivityId,
    batchId: randomUUID(),
    category: 'IMAGE',
    originalName: 'slots.png',
    mimeType: 'image/png',
    sizeBytes: 8,
  });
  const payload = await response.json();
  if (response.status !== 200 || !payload?.data?.id)
    throw new Error(`Session creation failed: ${response.status}`);
  const session = { host, user, id: payload.data.id };
  sessions.push(session);
  return session;
}
function upload(session) {
  const bytes = Buffer.from('89504e470d0a1a0a', 'hex');
  const stream = Readable.from(
    (async function* () {
      yield bytes.subarray(0, 4);
      await gate;
      yield bytes.subarray(4);
    })(),
  );
  return fetch(`http://${session.host}/api/v1/uploads/local/${session.id}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${session.user.token}`,
      'content-type': 'image/png',
      'content-length': '8',
    },
    body: stream,
    duplex: 'half',
  });
}
async function waitFor(count) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (
      (await db.uploadStreamLease.count({
        where: { status: 'ACTIVE', expiresAt: { gt: new Date() } },
      })) === count
    )
      return;
    await sleep(20);
  }
  throw new Error(`Expected ${count} live leases`);
}
async function main() {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  if (name !== 'easyhe_rel_be_01') throw new Error('Refusing non-staging database');
  const promises = [];
  let ninthStatus = null;
  let probeError = null;
  let heldIdleInTransactionPeak = 0;
  let heldActiveLeaseMinimum = 8;
  const feedTimes = [];
  try {
    for (let index = 0; index < 8; index++) {
      const session = await create(index);
      promises.push(upload(session));
      await waitFor(index + 1);
    }
    const ninth = await create(8);
    // Ninth request must fail before its body is consumed.
    const response = await fetch(`http://${ninth.host}/api/v1/uploads/local/${ninth.id}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${ninth.user.token}`,
        'content-type': 'image/png',
        'content-length': '8',
      },
      body: Buffer.from('89504e470d0a1a0a', 'hex'),
    });
    ninthStatus = response.status;
    if (ninthStatus !== 429) throw new Error(`Expected ninth stream 429, got ${ninthStatus}`);
    for (let index = 0; index < 10; index++) {
      const [sample] = await db.$queryRaw`
        SELECT count(*)::integer AS count FROM pg_stat_activity
        WHERE datname = current_database() AND state = 'idle in transaction'`;
      heldIdleInTransactionPeak = Math.max(heldIdleInTransactionPeak, sample.count);
      const active = await db.uploadStreamLease.count({
        where: { status: 'ACTIVE', expiresAt: { gt: new Date() } },
      });
      heldActiveLeaseMinimum = Math.min(heldActiveLeaseMinimum, active);
      const started = performance.now();
      const feed = await fetch(
        `http://${hosts[index % 2]}/api/v1/activities/${fixture.users[320 + index].vars.checkinActivityId}/checkins/feed?page=1&pageSize=20`,
        {
          headers: { authorization: `Bearer ${fixture.users[320 + index].token}` },
        },
      );
      if (feed.status !== 200) throw new Error(`Feed failed: ${feed.status}`);
      feedTimes.push(performance.now() - started);
      await sleep(200);
    }
  } catch (error) {
    probeError = error;
  } finally {
    release();
  }
  const responses = await Promise.allSettled(promises);
  const accepted = responses.filter(
    (result) => result.status === 'fulfilled' && result.value.status === 200,
  ).length;
  for (const [index, session] of sessions.entries()) {
    const uploaded =
      responses[index]?.status === 'fulfilled' && responses[index].value.status === 200;
    const path = uploaded && !probeError ? 'complete' : 'cancel';
    const response = await request(session.host, `sessions/${session.id}/${path}`, session.user);
    if (response.status !== 200 && !probeError)
      probeError = new Error(`Finalization failed: ${response.status}`);
  }
  if (probeError) throw probeError;
  const active = await db.uploadStreamLease.count({ where: { status: 'ACTIVE' } });
  feedTimes.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      hosts,
      accepted,
      ninthStatus,
      active,
      heldActiveLeaseMinimum,
      heldIdleInTransactionPeak,
      feedP95Ms: Number(feedTimes[Math.ceil(feedTimes.length * 0.95) - 1].toFixed(1)),
      sessions: sessions.length,
    }),
  );
  if (accepted !== 8 || active !== 0 || heldActiveLeaseMinimum !== 8) process.exitCode = 1;
}
main()
  .finally(() => db.$disconnect())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
