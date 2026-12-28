/**
 * M8-REL-01 G0 干跑 / 发布前观测包（本机）。
 *
 * 串联：migrate status → integrate:m8-be-06 → 读取 QA-02 最新证据 →
 * 按 M8-PM-02 §7 评估 Go/No-Go（自动项 + 人工缺口）。
 *
 * 用法：npm run integrate:m8-rel-01
 * 证据：docs/archive/reports/m8-rel-01-g0-dryrun-latest.json
 *
 * 成功退出 ≠ 正式灰度 / 生产 Accepted。正式发布须 PM 书面放行。
 */
require('dotenv/config');
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const reportPath = join(root, 'docs', 'archive', 'reports', 'm8-rel-01-g0-dryrun-latest.json');
const qa02Path = join(root, 'docs', 'archive', 'reports', 'm8-qa-02-release-drill-latest.json');
const fe01Baseline = resolve(
  root,
  '..',
  'wechat-miniprogram',
  'docs',
  'm8-fe-01-package-baseline-latest.json',
);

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
  return {
    ok: (result.status ?? 1) === 0,
    status: result.status,
    elapsedMs: Date.now() - started,
    tail: `${result.stdout || ''}\n${result.stderr || ''}`.trim().slice(-800),
  };
}

function loadJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function main() {
  const startedAt = new Date().toISOString();
  const steps = [];

  process.stdout.write('RUN  db:migrate:status ... ');
  const migrate = runNpm('db:migrate:status');
  steps.push({ id: 'migrate_status', ...migrate });
  console.log(migrate.ok ? `PASS ${migrate.elapsedMs}ms` : `FAIL`);
  if (!migrate.ok) {
    fail(startedAt, steps, 'migrate status failed');
    return;
  }

  process.stdout.write('RUN  integrate:m8-be-06 ... ');
  const ops = runNpm('integrate:m8-be-06');
  steps.push({ id: 'ops_smoke', ...ops });
  console.log(ops.ok ? `PASS ${ops.elapsedMs}ms` : `FAIL`);
  if (!ops.ok) {
    fail(startedAt, steps, 'ops smoke failed');
    return;
  }

  const qa02 = loadJson(qa02Path);
  const qa02Ok = Boolean(qa02?.ok);
  steps.push({
    id: 'qa02_evidence',
    ok: qa02Ok,
    detail: qa02Ok
      ? `ok=${qa02.ok}; finishedAt=${qa02.finishedAt}`
      : 'missing or not ok — re-run integrate:m8-qa-02',
  });
  console.log(qa02Ok ? 'PASS  qa02 evidence' : 'WARN  qa02 evidence missing/not ok');

  const feBaseline = loadJson(fe01Baseline);
  const feBaselineOk = Boolean(feBaseline);
  steps.push({
    id: 'fe01_package_baseline',
    ok: feBaselineOk,
    detail: feBaselineOk
      ? `present keys=${Object.keys(feBaseline).slice(0, 8).join(',')}`
      : 'M8-FE-01 baseline JSON missing',
  });

  const checklist = [
    {
      id: 'compose_or_ops',
      label: '编排/运维烟测',
      requiredFor: 'G0',
      status: ops.ok ? 'PASS' : 'FAIL',
      evidence: 'integrate:m8-be-06',
    },
    {
      id: 'migrate_clean',
      label: 'migrate status 干净',
      requiredFor: 'G0',
      status: migrate.ok ? 'PASS' : 'FAIL',
      evidence: 'db:migrate:status',
    },
    {
      id: 'backup_drill',
      label: '可恢复备份演练证据',
      requiredFor: 'G0',
      status: qa02Ok ? 'PASS' : 'BLOCKED',
      evidence: 'integrate:m8-qa-02 / M8-BE-05',
    },
    {
      id: 'alert_channel',
      label: '告警通道（本机 SQL 库存可查）',
      requiredFor: 'G0',
      status: ops.ok ? 'PASS_CONDITIONAL' : 'FAIL',
      evidence: 'ops smoke alert inventory；云告警未接入',
    },
    {
      id: 'fe01_device',
      label: 'M8-FE-01 真机矩阵',
      requiredFor: 'G1',
      status: 'BLOCKED',
      evidence: '真机/弱网未签收；仅有体积基线文件=' + String(feBaselineOk),
    },
    {
      id: 'pm02_thresholds',
      label: 'M8-PM-02 §二阈值书面确认',
      requiredFor: 'G1',
      status: 'BLOCKED',
      evidence: '建议值待用户确认',
    },
    {
      id: 'qa01_roles',
      label: 'M8-QA-01 全角色手工',
      requiredFor: 'G3',
      status: 'BLOCKED',
      evidence: 'Self Test 有条件；角色矩阵 NOT_RUN',
    },
    {
      id: 'cloud_rollout',
      label: '云上镜像滚动',
      requiredFor: 'G1',
      status: 'BLOCKED',
      evidence: '未做',
    },
  ];

  const g0Blockers = checklist.filter(
    (c) => c.requiredFor === 'G0' && (c.status === 'FAIL' || c.status === 'BLOCKED'),
  );
  const g1Blockers = checklist.filter(
    (c) =>
      (c.requiredFor === 'G1' || c.requiredFor === 'G3') &&
      (c.status === 'FAIL' || c.status === 'BLOCKED'),
  );

  const decision = {
    g0DryRun: g0Blockers.length === 0 ? 'PASS' : 'FAIL',
    enterG1: 'NO_GO',
    formalRelease: 'NO_GO',
    reason:
      g1Blockers.length > 0
        ? `G1+ blockers: ${g1Blockers.map((b) => b.id).join(', ')}`
        : 'no G1 blockers (unexpected)',
  };

  const finishedAt = new Date().toISOString();
  const report = {
    task: 'M8-REL-01',
    startedAt,
    finishedAt,
    ok: decision.g0DryRun === 'PASS',
    decision,
    owners: {
      primary: 'PM',
      executedBy: 'BE (dry-run automation)',
      fe: 'M8-FE-01 Developing — 不代签真机',
    },
    checklist,
    steps: steps.map(({ tail, ...rest }) => rest),
    tails: Object.fromEntries(
      steps.filter((s) => s.tail).map((s) => [s.id, s.tail]),
    ),
    note: 'G0 dry-run only; AI 不代签生产灰度或 Accepted',
  };

  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`wrote ${reportPath}`);
  console.log(
    `DECISION g0DryRun=${decision.g0DryRun} enterG1=${decision.enterG1} formalRelease=${decision.formalRelease}`,
  );

  if (decision.g0DryRun !== 'PASS') {
    console.error('M8_REL_01_G0_DRYRUN_FAIL');
    process.exit(1);
  }
  console.log('M8_REL_01_G0_DRYRUN_OK');
}

function fail(startedAt, steps, message) {
  const report = {
    task: 'M8-REL-01',
    startedAt,
    finishedAt: new Date().toISOString(),
    ok: false,
    decision: {
      g0DryRun: 'FAIL',
      enterG1: 'NO_GO',
      formalRelease: 'NO_GO',
      reason: message,
    },
    steps: steps.map(({ tail, ...rest }) => rest),
    error: message,
  };
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.error('M8_REL_01_G0_DRYRUN_FAIL');
  process.exit(1);
}

main();
