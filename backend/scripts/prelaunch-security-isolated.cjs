/** Uses a NEW database in the local Docker container. Never connects to the application database. */
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function run(binary, args, env = process.env) {
  const result = spawnSync(binary, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`Command failed: ${binary} (exit ${result.status})\n${result.stderr || ''}`);
  return result.stdout;
}
const name = `easyhe_prelaunch_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const container = 'easyhe-postgres-1';
const variables = JSON.parse(run('docker', ['inspect', '--format', '{{json .Config.Env}}', container]));
const values = Object.fromEntries(variables.map((entry) => { const n = entry.indexOf('='); return [entry.slice(0, n), entry.slice(n + 1)]; }));
const databaseUrl = `postgresql://${encodeURIComponent(values.POSTGRES_USER)}:${encodeURIComponent(values.POSTGRES_PASSWORD)}@127.0.0.1:55434/${name}?schema=public`;
if (!/^easyhe_prelaunch_[a-f0-9]{12}$/.test(name)) throw new Error('Invalid isolated database name');
let created = false;
let failed = false;
try {
  run('docker', ['exec', container, 'createdb', '-U', values.POSTGRES_USER, name]);
  created = true;
  const env = { ...process.env, DATABASE_URL: databaseUrl, EASYHE_PRELAUNCH_ISOLATED: '1' };
  if (process.argv.includes('--schema-only')) {
    console.log('SCHEMA-ONLY: verifying behavior against Prisma schema; NOT verifying migration replay.');
    run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'db', 'push', '--skip-generate'], env);
  } else {
    run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], env);
  }
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules/jest/bin/jest.js'),
    'test/prelaunch-security.integration.spec.ts', 'test/upload.api.e2e.spec.ts',
    'test/idor-matrix.integration.spec.ts', 'test/idor-matrix.api.e2e.spec.ts',
    '--runInBand'], { cwd: root, env, stdio: 'inherit' });
  failed = result.status !== 0;
} catch (error) {
  // Never print container variables or connection strings.
  console.error(String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g, '[DATABASE_URL]'));
  failed = true;
} finally {
  if (created) run('docker', ['exec', container, 'dropdb', '-U', values.POSTGRES_USER, '--force', name]);
}
process.exitCode = failed ? 1 : 0;
