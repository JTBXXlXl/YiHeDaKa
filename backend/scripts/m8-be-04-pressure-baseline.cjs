/**
 * M8-BE-04 本机并发/压力基线。
 * 复用既有正确性并发套件并记录墙钟耗时；不发明产品规则，不做生产容量签收。
 *
 * 用法：node scripts/m8-be-04-pressure-baseline.cjs
 * 可选：EASYHE_M8_BE_04_OUT=docs/archive/reports/m8-be-04-baseline-run.json
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const outPath =
  process.env.EASYHE_M8_BE_04_OUT ||
  path.join(root, 'docs', 'archive', 'reports', 'm8-be-04-baseline-run.json');

/** @type {{ area: string; specs: string[]; note: string; extraArgs?: string[] }[]} */
const suites = [
  {
    area: 'checkin_daily_limit',
    specs: ['test/checkin.integration.spec.ts'],
    note: '同日幂等重试 + 多键并发不超日上限（正确性）',
  },
  {
    area: 'qr_scan_rate',
    specs: ['test/signin-scan-rate.integration.spec.ts', 'test/signin.integration.spec.ts'],
    note: '扫码限流原子性 + 签到并发去重',
  },
  {
    area: 'websocket_progress',
    specs: ['test/signin-progress.gateway.e2e.spec.ts'],
    note: '场次进度 Gateway 功能/重连；非多客户端压测',
  },
  {
    area: 'queue_outbox_cleanup',
    specs: ['test/outbox.integration.spec.ts', 'test/file-cleanup.integration.spec.ts'],
    extraArgs: [
      '--testNamePattern',
      'duplicate|recovers an interrupted RUNNING lease|relay|idempot',
    ],
    note: 'Outbox 幂等 + 清理双 claim 不双删（聚焦并发用例）',
  },
  {
    area: 'reminder_nudge',
    specs: ['test/nudge.integration.spec.ts'],
    note: '催办限频/完成筛除；notification.worker 需停 live worker 另跑',
  },
  {
    area: 'video_upload_adjacent',
    specs: ['test/video-metadata.spec.ts', 'test/upload.api.e2e.spec.ts'],
    note: '视频元数据与上传会话并发创建；无封面任务积压压测',
  },
  {
    area: 'export_bounded_read',
    specs: ['test/export.integration.spec.ts'],
    note: '导出分批读取正确性；大群整范围聚合未压',
  },
  {
    area: 'slow_query_hook',
    specs: ['test/observability.integration.spec.ts'],
    note: '慢查询事件 + 5xx 日志脱敏（含本卡修复前后对照）',
  },
];

function parseSummary(combined) {
  // e.g. "Tests:       1 failed, 8 passed, 9 total" or "Tests:       3 passed, 3 total"
  const line = combined
    .split(/\r?\n/)
    .reverse()
    .find((row) => /^\s*Tests:/.test(row));
  if (!line) return { passed: 0, failed: 0, total: 0 };
  const failed = Number((/\b(\d+)\s+failed\b/.exec(line) || [])[1] || 0);
  const passed = Number((/\b(\d+)\s+passed\b/.exec(line) || [])[1] || 0);
  const total = Number((/\b(\d+)\s+total\b/.exec(line) || [])[1] || passed + failed);
  return { passed, failed, total };
}

function runJest(specs, extraArgs = []) {
  const started = Date.now();
  const jestBin = path.join(root, 'node_modules', 'jest', 'bin', 'jest.js');
  const result = spawnSync(
    process.execPath,
    [jestBin, ...specs, ...extraArgs, '--runInBand', '--forceExit'],
    {
      cwd: root,
      encoding: 'utf8',
      env: process.env,
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  const durationMs = Date.now() - started;
  const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
  const error = result.error ? String(result.error) : '';
  const summary = parseSummary(combined);
  // Windows 上 --forceExit 偶发 UV_HANDLE_CLOSING 非零退出；以 Jest 摘要为准。
  const ok = summary.failed === 0 && summary.passed > 0;
  return {
    exitCode: result.status ?? 1,
    durationMs,
    ...summary,
    ok,
    softExitNoise: ok && (result.status ?? 1) !== 0,
    tail: (error || combined).trim().split(/\r?\n/).slice(-16).join('\n'),
  };
}

function main() {
  const startedAt = new Date().toISOString();
  /** @type {any[]} */
  const rows = [];
  let allOk = true;

  console.log(`M8-BE-04 pressure baseline  start=${startedAt}`);
  for (const suite of suites) {
    process.stdout.write(`→ ${suite.area} ... `);
    const run = runJest(suite.specs, suite.extraArgs || []);
    rows.push({
      area: suite.area,
      note: suite.note,
      specs: suite.specs,
      extraArgs: suite.extraArgs || [],
      ...run,
    });
    allOk = allOk && run.ok;
    const noise = run.softExitNoise ? ' (soft-exit)' : '';
    console.log(
      `${run.ok ? 'PASS' : 'FAIL'}  ${run.durationMs}ms  tests=${run.passed}p/${run.failed}f${noise}`,
    );
    if (!run.ok) console.log(run.tail);
  }

  const payload = {
    task: 'M8-BE-04',
    startedAt,
    finishedAt: new Date().toISOString(),
    host: process.platform,
    node: process.version,
    ok: allOk,
    rows,
    capacityNotes: [
      '本脚本测量的是本机正确性并发套件墙钟，不是生产 QPS/容量签收。',
      'Worker 硬顶：notification concurrency=1，export concurrency=2。',
      '已知风险：大群 MEMBER 显式排序 / DATE / ACTIVITY 导出整范围聚合；多实例 WebSocket/扫码未压。',
      '慢查询默认阈值 SLOW_QUERY_THRESHOLD_MS=500；生产应用 pg_stat_statements + EXPLAIN 另开运维窗口。',
      '5xx 日志：ApiExceptionFilter 已本地 redact 且不落 stack（本卡修复）。',
    ],
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nwrote ${outPath}`);
  console.log(allOk ? 'BASELINE_OK' : 'BASELINE_FAIL');
  process.exit(allOk ? 0 : 1);
}

main();
