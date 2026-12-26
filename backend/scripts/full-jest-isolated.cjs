/* Disposable local PostgreSQL only. Never loads .env or connects to application data. */
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
  createWriteStream,
} = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const name = `easyhe-full-${randomUUID()}`;
const database = `easyhe_prelaunch_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const redisName = `${name}-redis`;
const temp = mkdtempSync(path.join(tmpdir(), 'easyhe-full-'));
const evidence = path.join(root, 'tmp', name);
mkdirSync(evidence, { recursive: true });
const empty = path.join(temp, 'empty.env');
const preload = path.join(temp, 'preload.cjs');
writeFileSync(empty, '');
writeFileSync(
  preload,
  `
const fs=require('node:fs');const Module=require('node:module');
const read=fs.readFileSync;
fs.readFileSync=function(file,options){
 if(typeof file==='string' && require('node:path').resolve(file)===${JSON.stringify(path.join(root, '.env'))}) return typeof options==='string' || options?.encoding ? '' : Buffer.alloc(0);
 return read.apply(this,arguments);
};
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
let redisCreated = false;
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
    'easyhe-test=full-jest',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    '-e',
    `POSTGRES_DB=${database}`,
    '-p',
    '127.0.0.1::5432',
    'postgres:16-alpine',
  );
  created = true;
  const deadline = Date.now() + 20000;
  while (true) {
    try {
      docker('exec', name, 'pg_isready', '-U', 'postgres', '-d', database);
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const address = docker('port', name, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  docker('image', 'inspect', 'redis:7.4-alpine', '--format', '{{.Id}}');
  docker(
    'run',
    '--detach',
    '--rm',
    '--pull',
    'never',
    '--name',
    redisName,
    '--label',
    'easyhe-test=full-jest',
    '-p',
    '127.0.0.1::6379',
    'redis:7.4-alpine',
  );
  redisCreated = true;
  const redisAddress = docker('port', redisName, '6379/tcp');
  assert.match(redisAddress, /^127\.0\.0\.1:\d+$/);
  const env = {
    ...process.env,
    DATABASE_URL: `postgresql://postgres@${address}/${database}?schema=public&connection_limit=8`,
    DOTENV_CONFIG_PATH: empty,
    NODE_ENV: 'test',
    TZ: 'Asia/Shanghai',
    APP_TIMEZONE: 'Asia/Shanghai',
    LOG_LEVEL: 'error',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: redisAddress.split(':')[1],
    REDIS_PASSWORD: '',
    REDIS_DB: '0',
    QUEUE_PREFIX: name,
    AUTH_TOKEN_PEPPER: 'isolated-only-auth-pepper-000000000000000000',
    PHONE_HASH_PEPPER: 'isolated-only-phone-pepper-000000000000000000',
    PHONE_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    CONTENT_SAFETY_DRAFT_KEY: Buffer.alloc(32, 2).toString('base64'),
    SIGNIN_QR_SECRET: 'isolated-only-signin-secret-000000000000000000',
    WECHAT_CONTENT_SAFETY_MODE: 'sandbox',
    WECHAT_NOTIFICATION_MODE: 'unavailable',
    WECHAT_APP_ID: 'isolated-app',
    WECHAT_APP_SECRET: 'isolated-test-only',
    COS_MODE: 'local',
    LOCAL_STORAGE_ROOT: `tmp/${name}/objects`,
    EASYHE_FULL_ISOLATED: '1',
    EASYHE_FULL_DATABASE: database,
    EASYHE_FULL_DATABASE_PORT: address.split(':')[1],
    EASYHE_P0_ISOLATED: '1',
    EASYHE_P1_03_ISOLATED: '1',
    EASYHE_PRELAUNCH_ISOLATED: '1',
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
  const tests = process.argv.slice(2);
  for (const spec of tests) assert.match(spec, /^test\/[a-z0-9.-]+\.spec\.ts$/);
  console.log(
    `Running ${tests.length ? tests.length + ' selected suites' : 'ALL Jest suites'}; evidence: ${evidence}`,
  );
  const log = createWriteStream(path.join(evidence, 'jest.log'));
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
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  await new Promise((resolve) => log.end(resolve));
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
    if (redisCreated) {
      assert.equal(
        docker('inspect', redisName, '--format', '{{index .Config.Labels \"easyhe-test\"}}'),
        'full-jest',
      );
      docker('rm', '--force', '--volumes', redisName);
    }
    if (created) {
      assert.match(name, /^easyhe-full-[0-9a-f-]+$/);
      assert.equal(
        docker('inspect', name, '--format', '{{index .Config.Labels "easyhe-test"}}'),
        'full-jest',
      );
      docker('rm', '--force', '--volumes', name);
      console.log('CLEANUP: disposable PostgreSQL container and anonymous volume removed');
    }
    unlinkSync(preload);
    unlinkSync(empty);
    rmdirSync(temp);
  });
