/** Test only a newly created, randomly named loopback Docker database. */
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const name = `easyhe_theme_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const container = 'easyhe-postgres-1';
function run(binary, args, env = process.env) {
  const result = spawnSync(binary, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${binary} failed: ${result.stderr || result.error || result.status}`);
  return result.stdout;
}
let created = false;
let user;
try {
  const entries = JSON.parse(run('docker', ['inspect', '--format', '{{json .Config.Env}}', container]));
  const values = Object.fromEntries(entries.map(entry => { const i = entry.indexOf('='); return [entry.slice(0, i), entry.slice(i + 1)]; }));
  user = values.POSTGRES_USER;
  const env = { ...process.env, EASYHE_P0_ISOLATED: '1', DATABASE_URL: `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(values.POSTGRES_PASSWORD)}@127.0.0.1:55434/${name}?schema=public` };
  run('docker', ['exec', container, 'createdb', '-U', user, name]);
  created = true;
  run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], env);
  console.log('Migration replay passed in isolated theme database.');
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules/jest/bin/jest.js'), 'test/user-theme.integration.spec.ts', '--runInBand'], { cwd: root, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Theme integration test failed.');
  run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'status'], env);
  console.log('Theme migration status verified.');
} catch (error) {
  console.error(String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g, '[DATABASE_URL]'));
  process.exitCode = 1;
} finally {
  if (created) {
    run('docker', ['exec', container, 'dropdb', '-U', user, '--force', name]);
    console.log('Isolated theme database removed.');
  }
}
