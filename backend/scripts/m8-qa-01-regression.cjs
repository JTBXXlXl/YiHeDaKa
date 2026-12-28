/**
 * M8-QA-01 BE 侧自动化回归：串联 M8-BE-01～06 integrate。
 * 用法：npm run integrate:m8-qa-01
 * 不替代真机 / M8-FE-01 / 全角色手工签收。
 */
require('dotenv/config');
const { spawnSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const reportPath = join(root, 'docs', 'archive', 'reports', 'm8-qa-01-regression-latest.json');
const steps = [
  { id: 'migrate_status', script: 'db:migrate:status', label: 'L0 migrate status' },
  { id: 'm8_be_01', script: 'integrate:m8-be-01', label: 'IDOR matrix' },
  { id: 'm8_be_02', script: 'integrate:m8-be-02', label: 'sensitive data' },
  { id: 'm8_be_03', script: 'integrate:m8-be-03', label: 'account deletion' },
  { id: 'm8_be_04', script: 'integrate:m8-be-04', label: 'concurrency baseline' },
  { id: 'm8_be_05', script: 'integrate:m8-be-05', label: 'backup restore drill' },
  { id: 'm8_be_06', script: 'integrate:m8-be-06', label: 'ops smoke' },
];

function runNpm(script) {
  const started = Date.now();
  const isWin = process.platform === 'win32';
  const result = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `npm run ${script}`], {
        cwd: root,
        encoding: 'utf8',
        env: process.env,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      })
    : spawnSync('npm', ['run', script], {
        cwd: root,
        encoding: 'utf8',
        env: process.env,
        maxBuffer: 20 * 1024 * 1024,
      });
  const elapsedMs = Date.now() - started;
  const out = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  const ok = (result.status ?? 1) === 0;
  return {
    ok,
    status: result.status,
    elapsedMs,
    error: result.error ? String(result.error.message || result.error) : undefined,
    tail: out.slice(-1200) || (result.error ? String(result.error) : ''),
  };
}

function main() {
  const startedAt = new Date().toISOString();
  const rows = [];

  for (const step of steps) {
    process.stdout.write(`RUN  ${step.id} (${step.script}) ... `);
    const result = runNpm(step.script);
    rows.push({
      id: step.id,
      script: step.script,
      label: step.label,
      ok: result.ok,
      status: result.status,
      elapsedMs: result.elapsedMs,
      tail: result.tail,
    });
    console.log(result.ok ? `PASS ${result.elapsedMs}ms` : `FAIL exit=${result.status} ${result.elapsedMs}ms`);
    if (!result.ok) {
      break;
    }
  }

  const finishedAt = new Date().toISOString();
  const ok = rows.length === steps.length && rows.every((r) => r.ok);
  const report = {
    task: 'M8-QA-01',
    startedAt,
    finishedAt,
    ok,
    note: 'BE automated gate only; FE/真机/全角色手工 ≠ covered',
    gaps: ['M8-FE-01', '真机矩阵', '客服/审核员角色手工', 'P2 接受记录需 PM'],
    rows: rows.map(({ tail, error, ...rest }) => ({ ...rest, error })),
    tails: Object.fromEntries(rows.map((r) => [r.id, r.tail])),
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`wrote ${reportPath}`);
  if (!ok) {
    console.error('M8_QA_01_BE_REGRESSION_FAIL');
    process.exit(1);
  }
  console.log('M8_QA_01_BE_REGRESSION_OK');
}

main();
