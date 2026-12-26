/* Disposable local PostgreSQL only. Never loads .env or connects to application data. */
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const name = `easyhe-retained-${randomUUID()}`;
const temp = mkdtempSync(path.join(tmpdir(), 'easyhe-retained-'));
const evidence = path.join(root, 'tmp', name);
mkdirSync(evidence, { recursive: true });
const empty = path.join(temp, 'empty.env');
const preload = path.join(temp, 'preload.cjs');
writeFileSync(empty, '');
writeFileSync(
  preload,
  `
const fs=require('node:fs');const Module=require('node:module');
const original=Module._extensions['.js'];
Module._extensions['.js']=(module,filename)=>{
  if(filename.replaceAll('\\\\','/').endsWith('/node_modules/.prisma/client/index.js')){
    const source=fs.readFileSync(filename,'utf8');
    if(!source.includes('warnEnvConflicts({'))throw new Error('Unsupported Prisma layout');
    module._compile(source.replace('warnEnvConflicts({','config.relativeEnvPaths = {};\\nwarnEnvConflicts({'),filename);
  }else original(module,filename);
};
`,
);
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
let created = false;
async function main() {
  assert.match(
    docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'),
    /^(npipe:|unix:)/,
  );
  docker('image', 'inspect', 'postgres:16-alpine', '--format', '{{.Id}}');
  docker(
    'run',
    '--detach',
    '--rm',
    '--pull',
    'never',
    '--name',
    name,
    '--label',
    'easyhe-test=retained-checkin',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    '-e',
    'POSTGRES_DB=p1_01',
    '-p',
    '127.0.0.1::5432',
    'postgres:16-alpine',
  );
  created = true;
  const deadline = Date.now() + 20000;
  while (true) {
    try {
      docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', 'p1_01');
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const address = docker('port', name, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const env = {
    ...process.env,
    DATABASE_URL: `postgresql://postgres@${address}/p1_01?schema=public&connection_limit=8`,
    DOTENV_CONFIG_PATH: empty,
    EASYHE_P1_ISOLATED: '1',
    EASYHE_RETAINED_ISOLATED: '1',
  };
  const prisma = path.join(root, 'node_modules/prisma/build/index.js');
  const migrationLog = execFileSync(
    process.execPath,
    [prisma, 'migrate', 'deploy', '--schema', path.join(root, 'prisma/schema.prisma')],
    { cwd: root, env, encoding: 'utf8', timeout: 60000 },
  );
  writeFileSync(path.join(evidence, 'migrate-deploy.log'), migrationLog);
  const statusLog = execFileSync(process.execPath, [prisma, 'migrate', 'status'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 60000,
  });
  writeFileSync(path.join(evidence, 'migrate-status.log'), statusLog);
  const tests =
    process.argv.length > 2
      ? process.argv.slice(2)
      : [
          'test/retained-checkin.integration.spec.ts',
          'test/checkin.integration.spec.ts',
          'test/checkin-lifecycle.integration.spec.ts',
          'test/checkin-history.integration.spec.ts',
          'test/activity-expiry-consistency.integration.spec.ts',
          'test/target-progress-calendar.integration.spec.ts',
          'test/upload.api.e2e.spec.ts',
          'test/retired-product-features.spec.ts',
        ];
  for (const spec of tests) assert.match(spec, /^test\/[a-z0-9.-]+\.spec\.ts$/);
  const child = spawn(
    process.execPath,
    [
      '--require',
      preload,
      path.join(root, 'node_modules/jest/bin/jest.js'),
      ...tests,
      '--runInBand',
      '--json',
      `--outputFile=${path.join(evidence, 'jest.json')}`,
    ],
    { cwd: root, env, stdio: 'inherit' },
  );
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  process.exitCode = status ?? 1;
  writeFileSync(
    path.join(evidence, 'summary.json'),
    JSON.stringify(
      {
        tests,
        exitCode: process.exitCode,
        migration: 'deploy and status passed',
        finishedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log(`Evidence: ${evidence}`);
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => {
    if (created) {
      assert.match(name, /^easyhe-retained-[0-9a-f-]+$/);
      assert.equal(
        docker('inspect', name, '--format', '{{index .Config.Labels "easyhe-test"}}'),
        'retained-checkin',
      );
      docker('rm', '--force', '--volumes', name);
      console.log('CLEANUP: disposable PostgreSQL container and anonymous volume removed');
    }
    unlinkSync(preload);
    unlinkSync(empty);
    rmdirSync(temp);
  });
