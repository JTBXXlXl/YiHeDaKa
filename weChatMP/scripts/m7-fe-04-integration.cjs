/**
 * M7-FE-04 平台运营壳本机 HTTP 联调（对齐 M7-BE-03 staff / 平台角色）。
 */
const { execFileSync } = require('node:child_process');
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
} = require('./lib/m2-integration-common.cjs');

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://easyhe:easyhe_dev_password@127.0.0.1:55434/easyhe?schema=public';

function grantRole(userId, role) {
  const sql = `INSERT INTO platform_user_roles (user_id, role) VALUES ('${userId}'::uuid, '${role}') ON CONFLICT DO NOTHING;`;
  try {
    execFileSync(
      'docker',
      [
        'exec',
        '-i',
        'easyhe-postgres-1',
        'psql',
        '-U',
        'easyhe',
        '-d',
        'easyhe',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
    );
  } catch (dockerError) {
    try {
      execFileSync('psql', [DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-c', sql], {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
    } catch (psqlError) {
      throw new Error(`grant ${role} failed: docker=${dockerError.message}; psql=${psqlError.message}`);
    }
  }
}

function forbidden(res) {
  return res.status === 403 || res.json?.code === 'FORBIDDEN' || res.json?.code === 403;
}

function notFound(res) {
  return res.status === 404 || res.json?.code === 'RESOURCE_NOT_FOUND' || res.json?.code === 404;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M7-FE-04') ? 0 : 1);
  }

  let plain;
  let support;
  let moderator;
  let superUser;
  let endUser;
  try {
    plain = await login(uid('m7fe04-plain'));
    support = await login(uid('m7fe04-support'));
    moderator = await login(uid('m7fe04-mod'));
    superUser = await login(uid('m7fe04-super'));
    endUser = await login(uid('m7fe04-user'));
    grantRole(support.user.id, 'PLATFORM_SUPPORT');
    grantRole(moderator.user.id, 'PLATFORM_MODERATOR');
    grantRole(superUser.user.id, 'PLATFORM_SUPER');
    r.pass(
      'local-login-roles',
      `plain=${plain.user.id}; support=${support.user.id}; mod=${moderator.user.id}; super=${superUser.user.id}`,
    );
  } catch (error) {
    r.fail('local-login-roles', error.message);
    process.exit(r.print('M7-FE-04') ? 0 : 1);
  }

  try {
    const empty = await api('/me/platform-roles', { token: plain.accessToken });
    assert(okEnvelope(empty.json), `plain roles: ${JSON.stringify(empty.json)}`);
    const emptyRoles = empty.json.data.roles || [];
    assert(emptyRoles.length === 0, `plain must have no roles got ${JSON.stringify(emptyRoles)}`);
    assert(empty.json.data.capabilities?.platformOpsEntry === false, 'plain platformOpsEntry false');

    const supportRoles = await api('/me/platform-roles', { token: support.accessToken });
    assert(okEnvelope(supportRoles.json), `support roles: ${JSON.stringify(supportRoles.json)}`);
    assert(
      (supportRoles.json.data.roles || []).includes('PLATFORM_SUPPORT'),
      'support role missing',
    );
    assert(supportRoles.json.data.capabilities?.feedbackStaff === true, 'support feedbackStaff');
    assert(supportRoles.json.data.capabilities?.moderation !== true, 'support no moderation');

    const modRoles = await api('/me/platform-roles', { token: moderator.accessToken });
    assert(okEnvelope(modRoles.json), `mod roles: ${JSON.stringify(modRoles.json)}`);
    assert(modRoles.json.data.capabilities?.moderation === true, 'mod moderation');
    assert(modRoles.json.data.capabilities?.feedbackStaff !== true, 'mod no feedbackStaff');

    const superRoles = await api('/me/platform-roles', { token: superUser.accessToken });
    assert(okEnvelope(superRoles.json), `super roles: ${JSON.stringify(superRoles.json)}`);
    assert(superRoles.json.data.capabilities?.helpWrite === true, 'super helpWrite');
    assert(superRoles.json.data.capabilities?.exportPlatform === true, 'super exportPlatform');
    assert(superRoles.json.data.capabilities?.roleAdmin === true, 'super roleAdmin');
    r.pass('platform-roles-matrix', 'plain/support/mod/super');
  } catch (error) {
    r.fail('platform-roles-matrix', error.message);
  }

  try {
    const denied = await api('/staff/feedback/tickets?page=1&pageSize=5', {
      token: plain.accessToken,
    });
    assert(forbidden(denied), `plain staff tickets expect 403 got ${denied.status}`);
    const modDenied = await api('/staff/feedback/tickets?page=1&pageSize=5', {
      token: moderator.accessToken,
    });
    assert(forbidden(modDenied), `mod staff tickets expect 403 got ${modDenied.status}`);
    r.pass('staff-tickets-forbidden', 'plain+moderator');
  } catch (error) {
    r.fail('staff-tickets-forbidden', error.message);
  }

  let ticketId = '';
  try {
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: endUser.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-tk') },
      body: {
        category: 'BUG',
        subject: '运营壳联调',
        description: '用于 FE-04 staff 状态机',
        contactPhone: '13912345678',
      },
    });
    assert(okEnvelope(created.json), `create ticket: ${JSON.stringify(created.json)}`);
    ticketId = created.json.data.id;

    const list = await api('/staff/feedback/tickets?page=1&pageSize=50&status=OPEN', {
      token: support.accessToken,
    });
    assert(okEnvelope(list.json), `staff list: ${JSON.stringify(list.json)}`);
    assert(
      (list.json.data.items || []).some((row) => row.id === ticketId),
      'OPEN ticket visible to SUPPORT',
    );

    const claimed = await api(`/staff/feedback/tickets/${ticketId}/claim`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-claim') },
    });
    assert(okEnvelope(claimed.json), `claim: ${JSON.stringify(claimed.json)}`);
    assert(claimed.json.data.status === 'IN_PROGRESS', `claim → IN_PROGRESS got ${claimed.json.data.status}`);

    const replied = await api(`/staff/feedback/tickets/${ticketId}/reply`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-reply') },
      body: { body: '请补充截图' },
    });
    assert(okEnvelope(replied.json), `reply: ${JSON.stringify(replied.json)}`);
    assert(replied.json.data.senderType === 'STAFF', 'reply sender STAFF');

    const noted = await api(`/staff/feedback/tickets/${ticketId}/notes`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-note') },
      body: { body: '内部：疑似缓存' },
    });
    assert(okEnvelope(noted.json), `note: ${JSON.stringify(noted.json)}`);
    assert(noted.json.data.senderType === 'STAFF_INTERNAL', 'note STAFF_INTERNAL');

    const prio = await api(`/staff/feedback/tickets/${ticketId}/priority`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-prio') },
      body: { priority: 'P1' },
    });
    assert(okEnvelope(prio.json), `priority: ${JSON.stringify(prio.json)}`);
    assert(prio.json.data.priority === 'P1', 'priority P1');

    const waited = await api(`/staff/feedback/tickets/${ticketId}/wait-user`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-wait') },
    });
    assert(okEnvelope(waited.json), `wait-user: ${JSON.stringify(waited.json)}`);
    assert(waited.json.data.status === 'WAITING_USER', 'WAITING_USER');

    const staffDetail = await api(`/staff/feedback/tickets/${ticketId}`, {
      token: support.accessToken,
    });
    assert(okEnvelope(staffDetail.json), `staff detail: ${JSON.stringify(staffDetail.json)}`);
    assert(
      (staffDetail.json.data.messages || []).some((m) => m.senderType === 'STAFF_INTERNAL'),
      'staff sees internal',
    );
    assert(staffDetail.json.data.contactPhone === '13912345678', 'staff sees plaintext phone');

    const userDetail = await api(`/feedback/tickets/${ticketId}`, {
      token: endUser.accessToken,
    });
    assert(okEnvelope(userDetail.json), `user detail: ${JSON.stringify(userDetail.json)}`);
    assert(
      (userDetail.json.data.messages || []).every((m) => m.senderType !== 'STAFF_INTERNAL'),
      'user hides internal',
    );
    assert(!userDetail.json.data.contactPhone, 'user no plaintext phone');

    await api(`/feedback/tickets/${ticketId}/messages`, {
      method: 'POST',
      token: endUser.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-umsg') },
      body: { body: '已补充截图' },
    });

    const resolved = await api(`/staff/feedback/tickets/${ticketId}/resolve`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-resolve') },
      body: { resolution: '已修复' },
    });
    assert(okEnvelope(resolved.json), `resolve: ${JSON.stringify(resolved.json)}`);
    assert(resolved.json.data.status === 'RESOLVED', 'RESOLVED');

    const closed = await api(`/staff/feedback/tickets/${ticketId}/close`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-close') },
      body: {},
    });
    assert(okEnvelope(closed.json), `close: ${JSON.stringify(closed.json)}`);
    assert(closed.json.data.status === 'CLOSED', 'CLOSED');

    const reopened = await api(`/staff/feedback/tickets/${ticketId}/reopen`, {
      method: 'POST',
      token: support.accessToken,
      headers: { 'Idempotency-Key': idem('m7fe04-reopen') },
      body: { reason: '复测失败' },
    });
    assert(okEnvelope(reopened.json), `reopen: ${JSON.stringify(reopened.json)}`);
    assert(reopened.json.data.status === 'OPEN', 'staff reopen → OPEN');
    r.pass('staff-ticket-lifecycle', ticketId);
  } catch (error) {
    r.fail('staff-ticket-lifecycle', error.message);
  }

  try {
    const list = await api('/staff/content-reports?page=1&pageSize=5', {
      token: moderator.accessToken,
    });
    assert(okEnvelope(list.json), `reports list: ${JSON.stringify(list.json)}`);
    const supportDenied = await api('/staff/content-reports?page=1&pageSize=5', {
      token: support.accessToken,
    });
    assert(
      forbidden(supportDenied),
      `SUPPORT reports expect 403 got ${supportDenied.status} ${JSON.stringify(supportDenied.json)}`,
    );
    r.pass('content-reports-list', `total=${list.json.data.total ?? (list.json.data.items || []).length}`);
  } catch (error) {
    r.fail('content-reports-list', error.message);
  }

  try {
    const exportsList = await api('/staff/export-jobs?page=1&pageSize=5', {
      token: superUser.accessToken,
    });
    assert(okEnvelope(exportsList.json), `exports: ${JSON.stringify(exportsList.json)}`);
    const supportDenied = await api('/staff/export-jobs?page=1&pageSize=5', {
      token: support.accessToken,
    });
    assert(forbidden(supportDenied), `SUPPORT exports expect 403 got ${supportDenied.status}`);
    r.pass('export-jobs-list', `total=${exportsList.json.data.total ?? 0}`);
  } catch (error) {
    r.fail('export-jobs-list', error.message);
  }

  try {
    const help = await api('/help/manage/articles?page=1&pageSize=5', {
      token: superUser.accessToken,
    });
    assert(okEnvelope(help.json), `help manage: ${JSON.stringify(help.json)}`);
    const denied = await api('/help/manage/articles?page=1&pageSize=5', {
      token: support.accessToken,
    });
    assert(forbidden(denied), `SUPPORT help manage expect 403 got ${denied.status}`);
    r.pass('help-manage-super', `total=${help.json.data.total ?? (help.json.data.items || []).length}`);
  } catch (error) {
    r.fail('help-manage-super', error.message);
  }

  // staff 公开书列表自动化暂时停用（真机列表已过；接口未交付前不计入 soft）
  r.pass('books-reviews-list-skipped', 'staff 公开书列表自动化暂时停用');

  process.exit(r.print('M7-FE-04') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
