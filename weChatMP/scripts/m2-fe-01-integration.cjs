/**
 * M2-FE-01 接口联调脚本：按前端同路径/头字段打本地后端。
 * 用法：node scripts/m2-fe-01-integration.cjs
 */
const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await response.json().catch(() => ({}));
      return { status: response.status, json };
    } catch (error) {
      lastError = error;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError;
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function login(localId) {
  const nonce = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const code = `local:${localId}.${nonce}`;
  const { status, json } = await api('/auth/wechat-login', {
    method: 'POST',
    body: { code },
  });
  assert(status === 200 || status === 201, `login ${localId} failed: ${status} ${JSON.stringify(json)}`);
  assert(json.code === 0 || json.code === '0' || json.code === 'OK', `login envelope: ${JSON.stringify(json)}`);
  return json.data;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, detail });

  try {
    const health = await fetch(`${BASE}/health/live`);
    assert(health.ok, `health not ok: ${health.status}`);
    pass('health', await health.text());
  } catch (error) {
    fail('health', error.message);
    print(results);
    process.exit(1);
  }

  let owner;
  let applicant;
  let outsider;
  try {
    owner = await login('owner');
    applicant = await login('applicant');
    outsider = await login('outsider');
    pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    fail('local-login', error.message);
    print(results);
    process.exit(1);
  }

  const idem = `group-create-${Date.now().toString(16)}abcdef`;
  let groupId = '';
  try {
    const blank = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': `${idem}-blank` },
      body: { name: '', visibility: 'DISCOVERABLE', joinPolicy: 'APPROVAL', showMemberList: true },
    });
    assert(blank.status === 400, `blank name expected 400 got ${blank.status}`);
    pass('create-validation-blank', blank.json.code);

    const created = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem },
      body: {
        name: '联调读书会',
        description: 'M2-FE-01',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
    });
    assert(created.status === 201, `create failed ${created.status} ${JSON.stringify(created.json)}`);
    groupId = created.json.data.id;
    assert(created.json.data.myRole === 'OWNER', `myRole=${created.json.data.myRole}`);
    pass('create-group', groupId);

    const replay = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem },
      body: {
        name: '联调读书会',
        description: 'M2-FE-01',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
    });
    assert(replay.status === 201 || replay.status === 200, `idempotent replay ${replay.status}`);
    assert(replay.json.data.id === groupId, 'idempotent id mismatch');
    pass('create-idempotent', replay.json.data.id);

    const conflict = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem },
      body: {
        name: '同键异参',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        showMemberList: false,
      },
    });
    assert(conflict.status === 409, `same key different body expected 409 got ${conflict.status}`);
    pass('create-idempotent-conflict', conflict.json.code);
  } catch (error) {
    fail('create-flow', error.message);
  }

  try {
    const detail = await api(`/groups/${groupId}`, { token: owner.accessToken });
    assert(detail.status === 200, `detail ${detail.status}`);
    assert(detail.json.data.myRole === 'OWNER', 'owner role missing');
    pass('owner-detail', detail.json.data.myRole);

    const publicSummary = await api(`/groups/${groupId}`, { token: outsider.accessToken });
    assert(publicSummary.status === 200, `public ${publicSummary.status}`);
    assert(!publicSummary.json.data.myRole, 'outsider should not have myRole');
    pass('discoverable-summary', `memberCount=${publicSummary.json.data.memberCount}`);

    const privateGroup = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': `${idem}-private` },
      body: { name: '私有联调圈', visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false },
    });
    const privateId = privateGroup.json.data.id;
    const hidden = await api(`/groups/${privateId}`, { token: outsider.accessToken });
    assert(hidden.status === 404, `private guess expected 404 got ${hidden.status}`);
    pass('private-id-guess', hidden.json.code);
  } catch (error) {
    fail('detail-visibility', error.message);
  }

  try {
    const apply = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: applicant.accessToken,
    });
    assert(apply.status === 200, `apply ${apply.status} ${JSON.stringify(apply.json)}`);
    assert(apply.json.data.status === 'PENDING', `status=${apply.json.data.status}`);
    const applicationId = apply.json.data.id;
    pass('apply-pending', applicationId);

    const apps = await api(`/groups/${groupId}/applications?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(apps.status === 200, `apps ${apps.status}`);
    assert(Array.isArray(apps.json.data.items), 'apps items');
    assert(apps.json.data.pageSize === 20, `pageSize=${apps.json.data.pageSize}`);
    pass('applications-page', `total=${apps.json.data.total}`);

    const memberDenied = await api(`/groups/${groupId}/applications?page=1&pageSize=20`, {
      token: outsider.accessToken,
    });
    assert(memberDenied.status === 403 || memberDenied.status === 404, `outsider apps ${memberDenied.status}`);
    pass('applications-permission', memberDenied.json.code);

    const approve = await api(`/groups/${groupId}/applications/${applicationId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(approve.status === 200, `approve ${approve.status} ${JSON.stringify(approve.json)}`);
    pass('approve', approve.json.data.status);

    const approveAgain = await api(`/groups/${groupId}/applications/${applicationId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(approveAgain.status === 409, `repeat approve expected 409 got ${approveAgain.status}`);
    pass('approve-conflict', approveAgain.json.code);

    const members = await api(`/groups/${groupId}/members?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(members.status === 200, `members ${members.status}`);
    assert(members.json.data.total >= 2, `member total ${members.json.data.total}`);
    pass('members-page', `total=${members.json.data.total}`);

    const memberView = await api(`/groups/${groupId}/members?page=1&pageSize=20`, {
      token: applicant.accessToken,
    });
    assert(memberView.status === 200, `member directory ${memberView.status}`);
    pass('member-directory-when-enabled', memberView.json.data.total);
  } catch (error) {
    fail('apply-review', error.message);
  }

  print(results);
  if (results.some((item) => !item.ok)) process.exit(1);
}

function print(results) {
  for (const item of results) {
    console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}  ${item.detail || ''}`);
  }
  const failed = results.filter((item) => !item.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
