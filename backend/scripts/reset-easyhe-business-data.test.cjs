/* Destructive tests ONLY inside the throwaway container created for this task. */
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const container = 'easyhe-reset-test-20261123';
const sql = readFileSync('scripts/reset-easyhe-business-data.sql', 'utf8');

function query(text, database = 'easyhe', expectSuccess = true) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      container,
      'psql',
      '-X',
      '-U',
      'reset_test',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
    ],
    { input: text, encoding: 'utf8' },
  );
  assert.equal(result.status === 0, expectSuccess, result.stdout + result.stderr);
  return result.stdout + result.stderr;
}

query(
  "INSERT INTO public.users(id, openid, updated_at) VALUES ('11111111-1111-4111-8111-111111111111', 'reset-test', CURRENT_TIMESTAMP);",
);
const migrations = query(
  'SELECT md5(jsonb_agg(to_jsonb(m) ORDER BY id)::text) FROM public._prisma_migrations m;',
);

assert.match(query(sql, 'postgres', false), /expected database easyhe/);
assert.match(query('SELECT count(*) FROM public.users;'), /^1/);
console.log('PASS wrong database rejected');

query('CREATE TABLE public.unrelated_keep_me (id int);');
assert.match(query(sql, 'easyhe', false), /unrecognized public tables/);
assert.match(query('SELECT count(*) FROM public.users;'), /^1/);
query('DROP TABLE public.unrelated_keep_me;');
console.log('PASS unknown table rejected without deleting users');

query(`CREATE FUNCTION public.reset_test_reinsert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO public.users(id, openid, updated_at) VALUES ('22222222-2222-4222-8222-222222222222','reset-trigger',CURRENT_TIMESTAMP); RETURN NULL; END $$;
CREATE TRIGGER reset_test AFTER TRUNCATE ON public.users EXECUTE FUNCTION public.reset_test_reinsert();`);
assert.match(query(sql, 'easyhe', false), /Reset verification failed/);
assert.match(query('SELECT openid FROM public.users;'), /^reset-test/);
query('DROP TRIGGER reset_test ON public.users; DROP FUNCTION public.reset_test_reinsert();');
console.log('PASS post-truncate verification failure rolls back all data');

// An unknown dependent table must not be silently removed through CASCADE.
query(
  'CREATE SCHEMA reset_other; CREATE TABLE reset_other.dependent (user_id uuid REFERENCES public.users(id));',
);
assert.match(query(sql, 'easyhe', false), /foreign key constraint/);
assert.match(query('SELECT count(*) FROM public.users;'), /^1/);
query('DROP TABLE reset_other.dependent; DROP SCHEMA reset_other;');
console.log('PASS external foreign key blocks reset atomically');

assert.match(query(sql), /EASYHE_BUSINESS_RESET_OK/);
assert.equal(
  query('SELECT md5(jsonb_agg(to_jsonb(m) ORDER BY id)::text) FROM public._prisma_migrations m;'),
  migrations,
);
assert.match(query('SELECT count(*) FROM public.users;'), /^0/);
assert.match(query('SELECT count(*) FROM public.audit_logs;'), /^1/);
assert.match(query('SELECT action FROM public.audit_logs;'), /BUSINESS_DATABASE_RESET/);
console.log('PASS reset clears business data and preserves migration rows and audit');

query(
  "INSERT INTO public.users(id, openid, updated_at) VALUES ('33333333-3333-4333-8333-333333333333','after-reset',CURRENT_TIMESTAMP);",
);
assert.match(query(sql), /EASYHE_BUSINESS_RESET_OK/);
assert.match(query('SELECT count(*) FROM public.users;'), /^0/);
assert.match(query('SELECT count(*) FROM public.audit_logs;'), /^1/);
console.log('PASS schema accepts new users and reset can be repeated');
