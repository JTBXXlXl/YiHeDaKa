/**
 * M7-FE-02 意见反馈 / 我的工单本机 HTTP 联调（对齐 M7-BE-02 用户 API；状态推进借 M7-BE-03 staff）。
 */
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
  checkinRules,
  isoIn,
  BASE,
} = require('./lib/m2-integration-common.cjs');

const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://easyhe:easyhe_dev_password@127.0.0.1:55434/easyhe?schema=public';

function conflictOrFail(res) {
  return (
    res.status === 409 ||
    res.json?.code === 'CONFLICT' ||
    res.json?.code === 409 ||
    /状态|不可|已/.test(String(res.json?.message || ''))
  );
}

function notFound(res) {
  return res.status === 404 || res.json?.code === 'RESOURCE_NOT_FOUND' || res.json?.code === 404;
}

async function putLocal(token, uploadUrl, mimeType, bytes) {
  const res = await fetch(`${ORIGIN}${uploadUrl}`, {
    method: 'PUT',
    headers: {
      'content-type': mimeType,
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  });
  assert(res.ok, `local PUT ${res.status} ${await res.text()}`);
}

async function uploadFeedbackImage(token) {
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m7fe02-img') },
    body: {
      batchId,
      category: 'IMAGE',
      originalName: 'feedback.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    },
  });
  assert(okEnvelope(sessionRes.json), `session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  assert(session.grant?.uploadUrl, `missing grant: ${JSON.stringify(session)}`);
  await putLocal(token, session.grant.uploadUrl, 'image/png', PNG);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  const fileId = completed.json.data.fileId;
  assert(fileId, `complete missing fileId: ${JSON.stringify(completed.json)}`);
  return { fileId, batchId };
}

function grantSupportRole(userId) {
  const sql = `INSERT INTO platform_user_roles (user_id, role) VALUES ('${userId}'::uuid, 'PLATFORM_SUPPORT') ON CONFLICT DO NOTHING;`;
  try {
    execFileSync(
      'docker',
      ['exec', '-i', 'easyhe-postgres-1', 'psql', '-U', 'easyhe', '-d', 'easyhe', '-v', 'ON_ERROR_STOP=1', '-c', sql],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
    );
    return;
  } catch (dockerError) {
    try {
      execFileSync('psql', [DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-c', sql], {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
    } catch (psqlError) {
      throw new Error(
        `grant SUPPORT failed: docker=${dockerError.message}; psql=${psqlError.message}`,
      );
    }
  }
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M7-FE-02') ? 0 : 1);
  }

  let user;
  let support;
  let stranger;
  try {
    user = await login(uid('m7fe02-user'));
    support = await login(uid('m7fe02-support'));
    stranger = await login(uid('m7fe02-stranger'));
    grantSupportRole(support.user.id);
    r.pass('local-login', `user=${user.user.id}; support=${support.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M7-FE-02') ? 0 : 1);
  }

  const userToken = user.accessToken;
  const supportToken = support.accessToken;
  let bugId = '';

  try {
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-bug') },
      body: {
        category: 'BUG',
        subject: '无法提交打卡',
        description: '点提交后白屏，复现稳定',
        contactPhone: '13800138000',
        clientContext: {
          pagePath: '/pages/checkin-submit/index',
          activityId: randomUUID(),
          env: 'develop',
          libVersion: '3.5.0',
          token: 'should-drop',
          latitude: '31.2',
        },
      },
    });
    assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
    const ticket = created.json.data;
    bugId = ticket.id;
    assert(ticket.status === 'OPEN', `expect OPEN got ${ticket.status}`);
    assert(ticket.priority === 'P2', `BUG default P2 got ${ticket.priority}`);
    assert(
      String(ticket.contactPhoneMasked || '').endsWith('8000'),
      `masked phone: ${ticket.contactPhoneMasked}`,
    );
    assert(!ticket.contactPhone, 'user detail must not expose plaintext phone');
    const ctx = ticket.clientContext || {};
    assert(ctx.pagePath === '/pages/checkin-submit/index', `pagePath kept: ${JSON.stringify(ctx)}`);
    assert(ctx.token === undefined && ctx.latitude === undefined, 'sensitive ctx dropped');

    const list = await api('/feedback/tickets?page=1&pageSize=20', { token: userToken });
    assert(okEnvelope(list.json), `list: ${JSON.stringify(list.json)}`);
    const items = list.json.data.items || [];
    assert(
      items.some((row) => row.id === bugId),
      'created BUG must appear in my list',
    );

    const detail = await api(`/feedback/tickets/${bugId}`, { token: userToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    assert(
      String(detail.json.data.contactPhoneMasked || '').endsWith('8000'),
      'detail masked phone',
    );
    r.pass('create-list-mask', bugId);
  } catch (error) {
    r.fail('create-list-mask', error.message);
  }

  try {
    assert(bugId, 'need bugId');
    const denied = await api(`/feedback/tickets/${bugId}`, { token: stranger.accessToken });
    assert(notFound(denied), `stranger expect 404 got ${denied.status} ${JSON.stringify(denied.json)}`);
    r.pass('stranger-404', String(denied.json.code || denied.status));
  } catch (error) {
    r.fail('stranger-404', error.message);
  }

  try {
    const cancelTicket = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-cancel') },
      body: {
        category: 'ACCOUNT',
        subject: '取消用例',
        description: '马上取消',
      },
    });
    assert(okEnvelope(cancelTicket.json), `cancel create: ${JSON.stringify(cancelTicket.json)}`);
    const id = cancelTicket.json.data.id;
    const cancelled = await api(`/feedback/tickets/${id}/cancel`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-cancel-act') },
    });
    assert(okEnvelope(cancelled.json), `cancel: ${JSON.stringify(cancelled.json)}`);
    assert(cancelled.json.data.status === 'CLOSED', 'OPEN cancel → CLOSED');
    assert(
      cancelled.json.data.resolution === 'USER_CANCELLED',
      `resolution USER_CANCELLED got ${cancelled.json.data.resolution}`,
    );

    const reopenDenied = await api(`/feedback/tickets/${id}/reopen`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-reopen-cancel') },
      body: { reason: '还想重开' },
    });
    assert(conflictOrFail(reopenDenied), `USER_CANCELLED reopen expect 409 got ${reopenDenied.status}`);
    r.pass('cancel-open', id);
  } catch (error) {
    r.fail('cancel-open', error.message);
  }

  try {
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-progress') },
      body: {
        category: 'REMINDER_NOTIFY',
        subject: '接单后不可取消',
        description: '用于 IN_PROGRESS 门禁',
      },
    });
    assert(okEnvelope(created.json), `progress create: ${JSON.stringify(created.json)}`);
    const id = created.json.data.id;
    const claimed = await api(`/staff/feedback/tickets/${id}/claim`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-claim') },
    });
    assert(okEnvelope(claimed.json), `claim: ${JSON.stringify(claimed.json)}`);
    assert(claimed.json.data.status === 'IN_PROGRESS', `expect IN_PROGRESS got ${claimed.json.data.status}`);

    const cancelDenied = await api(`/feedback/tickets/${id}/cancel`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-cancel-progress') },
    });
    assert(conflictOrFail(cancelDenied), `IN_PROGRESS cancel expect 409 got ${cancelDenied.status}`);
    r.pass('in-progress-no-cancel', id);
  } catch (error) {
    r.fail('in-progress-no-cancel', error.message);
  }

  try {
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-wait') },
      body: {
        category: 'OTHER',
        subject: '建议导出',
        description: '希望增加月报导出',
      },
    });
    assert(okEnvelope(created.json), `wait create: ${JSON.stringify(created.json)}`);
    const id = created.json.data.id;
    assert(created.json.data.priority === 'P3', 'OTHER → P3');

    await api(`/staff/feedback/tickets/${id}/claim`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-wait-claim') },
    });
    const waited = await api(`/staff/feedback/tickets/${id}/wait-user`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-wait-user') },
    });
    assert(okEnvelope(waited.json), `wait-user: ${JSON.stringify(waited.json)}`);
    assert(waited.json.data.status === 'WAITING_USER', `expect WAITING_USER got ${waited.json.data.status}`);

    const supplemented = await api(`/feedback/tickets/${id}/messages`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-msg') },
      body: { body: '补充：需要按圈子导出' },
    });
    assert(okEnvelope(supplemented.json), `supplement: ${JSON.stringify(supplemented.json)}`);
    assert(
      supplemented.json.data.status === 'IN_PROGRESS',
      `WAITING_USER reply → IN_PROGRESS got ${supplemented.json.data.status}`,
    );

    const resolved = await api(`/staff/feedback/tickets/${id}/resolve`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-resolve') },
      body: { resolution: '已排期' },
    });
    assert(okEnvelope(resolved.json), `resolve: ${JSON.stringify(resolved.json)}`);
    assert(resolved.json.data.status === 'RESOLVED', 'expect RESOLVED');

    const reopenEmpty = await api(`/feedback/tickets/${id}/reopen`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-reopen-empty') },
      body: { reason: '' },
    });
    assert(
      reopenEmpty.status === 400 ||
        reopenEmpty.json?.code === 'VALIDATION_FAILED' ||
        reopenEmpty.json?.code === 400,
      `empty reason expect 400 got ${reopenEmpty.status}`,
    );

    const reopened = await api(`/feedback/tickets/${id}/reopen`, {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-reopen') },
      body: { reason: '问题仍在，导出未上线' },
    });
    assert(okEnvelope(reopened.json), `reopen: ${JSON.stringify(reopened.json)}`);
    assert(reopened.json.data.status === 'OPEN', `reopen → OPEN got ${reopened.json.data.status}`);
    r.pass('wait-supplement-reopen', id);
  } catch (error) {
    r.fail('wait-supplement-reopen', error.message);
  }

  try {
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-note') },
      body: {
        category: 'BUG',
        subject: '内部备注用例',
        description: '用户可见性',
      },
    });
    assert(okEnvelope(created.json), `note create: ${JSON.stringify(created.json)}`);
    const id = created.json.data.id;
    await api(`/staff/feedback/tickets/${id}/claim`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-note-claim') },
    });
    const noted = await api(`/staff/feedback/tickets/${id}/notes`, {
      method: 'POST',
      token: supportToken,
      headers: { 'Idempotency-Key': idem('m7fe02-note-body') },
      body: { body: '内部：疑似缓存，勿对用户说' },
    });
    assert(okEnvelope(noted.json), `note: ${JSON.stringify(noted.json)}`);

    const userDetail = await api(`/feedback/tickets/${id}`, { token: userToken });
    assert(okEnvelope(userDetail.json), `user detail: ${JSON.stringify(userDetail.json)}`);
    const messages = userDetail.json.data.messages || [];
    assert(
      messages.every((m) => String(m.senderType).toUpperCase() !== 'STAFF_INTERNAL'),
      `internal leaked: ${JSON.stringify(messages)}`,
    );

    const staffDetail = await api(`/staff/feedback/tickets/${id}`, { token: supportToken });
    assert(okEnvelope(staffDetail.json), `staff detail: ${JSON.stringify(staffDetail.json)}`);
    assert(
      (staffDetail.json.data.messages || []).some(
        (m) => String(m.senderType).toUpperCase() === 'STAFF_INTERNAL',
      ),
      'staff must see internal note',
    );
    r.pass('internal-note-hidden', id);
  } catch (error) {
    r.fail('internal-note-hidden', error.message);
  }

  try {
    const { fileId, batchId } = await uploadFeedbackImage(userToken);
    const created = await api('/feedback/tickets', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-attach') },
      body: {
        category: 'CHECKIN_UPLOAD',
        subject: '上传失败截图',
        description: '附件绑定 FEEDBACK_ATTACHMENT',
        attachmentFileIds: [fileId],
      },
    });
    assert(okEnvelope(created.json), `attach create: ${JSON.stringify(created.json)}`);
    const ticketId = created.json.data.id;
    const detail = await api(`/feedback/tickets/${ticketId}`, { token: userToken });
    assert(okEnvelope(detail.json), `attach detail: ${JSON.stringify(detail.json)}`);
    const attachments = detail.json.data.attachments || [];
    assert(
      attachments.some((row) => row.fileId === fileId),
      `attachment missing: ${JSON.stringify(attachments)}`,
    );
    assert(
      attachments.every(
        (row) => String(row.purpose || '').toUpperCase() === 'FEEDBACK_ATTACHMENT',
      ),
      `purpose: ${JSON.stringify(attachments)}`,
    );

    const act = await api('/activities', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-act') },
      body: {
        type: 'CHECKIN',
        title: `M7FE02附件${Date.now().toString(16).slice(-5)}`,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: {
          ...checkinRules(),
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: true, required: false, maxCount: 9 },
            file: { enabled: false, required: false, maxCount: 5 },
            minimumContentTypes: 1,
          },
        },
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    const activityId = act.json.data.id;
    await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: userToken,
    });

    const checkin = await api('/checkins', {
      method: 'POST',
      token: userToken,
      headers: { 'Idempotency-Key': idem('m7fe02-ck') },
      body: {
        activityId,
        title: '反馈附件不可打卡',
        text: '应拒绝',
        imageFileIds: [fileId],
        batchId,
      },
    });
    assert(
      conflictOrFail(checkin) || notFound(checkin) || checkin.status >= 400,
      `feedback file must not bind checkin: ${checkin.status} ${JSON.stringify(checkin.json)}`,
    );
    r.pass('attachment-not-checkin-bindable', fileId);
  } catch (error) {
    r.fail('attachment-not-checkin-bindable', error.message);
  }

  process.exit(r.print('M7-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
