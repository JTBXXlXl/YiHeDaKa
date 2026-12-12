/** REL-BE-01 staging HTTP driver. Credentials are read from an ignored fixture file. */
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');

const fixturePath = process.env.EASYHE_REL_BE_01_FIXTURE;
if (!fixturePath)
  throw new Error('Set EASYHE_REL_BE_01_FIXTURE to an isolated staging fixture JSON');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const base = new URL(fixture.baseUrl);
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
  throw new Error('HTTPS is required outside localhost');
if (process.env.EASYHE_REL_BE_01_CONFIRM_HOST !== base.host)
  throw new Error(`Set EASYHE_REL_BE_01_CONFIRM_HOST=${base.host} to confirm the target`);
if (
  !Array.isArray(fixture.users) ||
  fixture.users.length === 0 ||
  !Array.isArray(fixture.scenarios)
)
  throw new Error('Fixture needs users and scenarios arrays');
if (!fixture.scenarios.length || !fixture.scenarios.every((s) => s.name && s.weight > 0 && s.path))
  throw new Error('Each scenario needs name, positive weight and path');
const stages = fixture.stages || [{ seconds: 30, rps: 10 }];
if (
  !stages.every(
    (s) =>
      Number.isInteger(s.seconds) &&
      s.seconds > 0 &&
      s.seconds <= 3600 &&
      Number.isInteger(s.rps) &&
      s.rps > 0 &&
      s.rps <= 5000,
  )
)
  throw new Error('Invalid stage');
const maxInFlight = Math.min(Number(fixture.maxInFlight || 2000), 5000);
const timeoutMs = Math.min(Number(fixture.timeoutMs || 30000), 60000);
if (
  !Number.isInteger(maxInFlight) ||
  maxInFlight < 1 ||
  !Number.isInteger(timeoutMs) ||
  timeoutMs < 1
)
  throw new Error('Invalid concurrency or timeout');

const results = new Map();
let started = 0;
let completed = 0;
let dropped = 0;
let inFlight = 0;
let userCursor = 0;
const pending = new Set();
const weightSum = fixture.scenarios.reduce((n, s) => n + s.weight, 0);
function pickScenario() {
  let point = Math.random() * weightSum;
  for (const scenario of fixture.scenarios) {
    point -= scenario.weight;
    if (point < 0) return scenario;
  }
  return fixture.scenarios.at(-1);
}
function substitute(value, user, key) {
  if (typeof value === 'string')
    return value.replace(/\{\{(\w+)\}\}/g, (_, name) => {
      if (name === 'idempotencyKey') return key;
      if (name === 'userId') return user.id;
      if (Object.hasOwn(user.vars || {}, name)) return String(user.vars[name]);
      throw new Error(`Missing fixture variable ${name}`);
    });
  if (Array.isArray(value)) return value.map((item) => substitute(item, user, key));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, user, key)]));
  return value;
}
function record(name, status, ms) {
  const entry = results.get(name) || { count: 0, statuses: {}, times: [] };
  entry.count++;
  entry.statuses[status] = (entry.statuses[status] || 0) + 1;
  entry.times.push(ms);
  results.set(name, entry);
}
async function issue(scenario, user) {
  const key = randomUUID();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    const path = substitute(scenario.path, user, key);
    const url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith('/api/v1/'))
      throw new Error('Scenario must target the configured /api/v1 origin');
    const headers = { Authorization: `Bearer ${user.token}` };
    if (scenario.body !== undefined) headers['Content-Type'] = 'application/json';
    if (scenario.idempotent) headers['Idempotency-Key'] = key;
    const body =
      scenario.body === undefined
        ? undefined
        : JSON.stringify(substitute(scenario.body, user, key));
    const response = await fetch(url, {
      method: scenario.method || 'GET',
      headers,
      body,
      signal: controller.signal,
    });
    // Consume the body so timings include transfer, but never persist response data.
    await response.arrayBuffer();
    record(scenario.name, String(response.status), performance.now() - start);
  } catch (error) {
    record(
      scenario.name,
      error.name === 'AbortError' ? 'timeout' : 'network_error',
      performance.now() - start,
    );
  } finally {
    clearTimeout(timer);
    completed++;
    inFlight--;
  }
}
function percentile(sorted, p) {
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(1)) : null;
}
async function main() {
  const runStart = new Date().toISOString();
  for (const stage of stages) {
    const stageStart = performance.now();
    const interval = 1000 / stage.rps;
    const attempts = stage.seconds * stage.rps;
    for (let i = 0; i < attempts; i++) {
      const wait = stageStart + i * interval - performance.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (inFlight >= maxInFlight) {
        dropped++;
        continue;
      }
      const user = fixture.users[userCursor++ % fixture.users.length];
      const scenario = pickScenario();
      started++;
      inFlight++;
      const work = issue(scenario, user);
      pending.add(work);
      work.finally(() => pending.delete(work));
    }
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, stageStart + stage.seconds * 1000 - performance.now())),
    );
  }
  await Promise.all(pending);
  const summary = Object.fromEntries(
    [...results].map(([name, value]) => {
      value.times.sort((a, b) => a - b);
      return [
        name,
        {
          count: value.count,
          statuses: value.statuses,
          p50Ms: percentile(value.times, 0.5),
          p95Ms: percentile(value.times, 0.95),
          p99Ms: percentile(value.times, 0.99),
        },
      ];
    }),
  );
  const output = {
    startedAt: runStart,
    endedAt: new Date().toISOString(),
    targetHost: base.host,
    users: fixture.users.length,
    stages,
    started,
    completed,
    dropped,
    scenarios: summary,
  };
  const outputPath = process.env.EASYHE_REL_BE_01_OUT;
  if (outputPath)
    fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  if (
    dropped ||
    Object.values(summary).some((s) =>
      Object.keys(s.statuses).some((status) => status === 'timeout' || status === 'network_error'),
    )
  )
    process.exitCode = 1;
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
