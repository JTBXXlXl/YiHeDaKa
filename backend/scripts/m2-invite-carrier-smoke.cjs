/**
 * M2 邀请载体真实微信冒烟：本地登录 → 建群 → 建邀请 → 四载体。
 * 用法：node scripts/m2-invite-carrier-smoke.cjs
 * 可选：EASYHE_API=http://127.0.0.1:3000/api/v1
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

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function print(results) {
  for (const row of results) {
    console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? ` — ${row.detail}` : ''}`);
  }
}

async function main() {
  const results = [];
  const pass = (name, detail) => results.push({ name, ok: true, detail });
  const fail = (name, detail) => results.push({ name, ok: false, detail });

  try {
    const health = await fetch(`${BASE}/health/ready`);
    assert(health.ok, `health not ok: ${health.status}`);
    pass('health-ready', await health.text());
  } catch (error) {
    fail('health-ready', error.message);
    print(results);
    process.exit(1);
  }

  let owner;
  try {
    owner = await login(`carrier-owner-${Date.now().toString(16)}`);
    pass('local-login', `user=${owner.user.id}`);
  } catch (error) {
    fail('local-login', error.message);
    print(results);
    process.exit(1);
  }

  let groupId = '';
  try {
    const idem = `carrier-group-${Date.now().toString(16)}abcdef`;
    const created = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem },
      body: {
        name: '载体冒烟群',
        description: 'M2 invite carrier smoke',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(created.status === 201, `create group ${created.status} ${JSON.stringify(created.json)}`);
    groupId = created.json.data.id;
    pass('create-group', groupId);
  } catch (error) {
    fail('create-group', error.message);
    print(results);
    process.exit(1);
  }

  let inviteId = '';
  let inviteCode = '';
  try {
    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: {
        targetType: 'GROUP',
        targetId: groupId,
        maxUses: 10,
      },
    });
    assert(invite.status === 201, `create invite ${invite.status} ${JSON.stringify(invite.json)}`);
    inviteId = invite.json.data.id;
    inviteCode = invite.json.data.code;
    assert(typeof inviteCode === 'string' && inviteCode.length === 43, `code length ${inviteCode?.length}`);
    pass('create-invite', inviteId);
  } catch (error) {
    fail('create-invite', error.message);
    print(results);
    process.exit(1);
  }

  const channelCode = 'smoke_ch';
  const carriers = [
    ['card', 'card'],
    ['url-link', 'urlLink'],
    ['mini-code', 'miniCode'],
    ['poster', 'poster'],
  ];

  let downloadPath = '';
  for (const [pathSeg, name] of carriers) {
    try {
      const res = await api(`/invites/${inviteId}/carriers/${pathSeg}`, {
        method: 'POST',
        token: owner.accessToken,
        body: { code: inviteCode, channelCode },
      });
      if (res.status >= 200 && res.status < 300 && (res.json.code === 0 || res.json.code === '0' || res.json.code === 'OK')) {
        const data = res.json.data || {};
        const hint =
          name === 'card'
            ? `path=${data.path || ''}`
            : name === 'urlLink'
              ? `url=${String(data.urlLink || '').slice(0, 48)}`
              : name === 'miniCode'
                ? `asset=${data.assetPath || data.qrAssetPath || ''}`
                : `qr=${data.qrAssetPath || ''}`;
        pass(`carrier-${name}`, hint);
        if (!downloadPath) downloadPath = data.assetPath || data.qrAssetPath || '';
      } else {
        fail(
          `carrier-${name}`,
          `${res.status} code=${res.json.code} msg=${res.json.message || JSON.stringify(res.json)}`,
        );
      }
    } catch (error) {
      fail(`carrier-${name}`, error.message);
    }
  }

  if (downloadPath) {
    try {
      const response = await fetch(`${BASE.replace(/\/api\/v1$/, '')}${downloadPath.startsWith('/api/') ? downloadPath : `/api/v1${downloadPath}`}`, {
        headers: { Authorization: `Bearer ${owner.accessToken}` },
      });
      const buf = Buffer.from(await response.arrayBuffer());
      const jpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      const png = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50;
      assert(response.ok, `asset http ${response.status}`);
      assert(jpeg || png, `unexpected image magic`);
      pass(
        'asset-download',
        `ct=${response.headers.get('content-type')} bytes=${buf.length} kind=${jpeg ? 'jpeg' : 'png'}`,
      );
    } catch (error) {
      fail('asset-download', error.message);
    }
  }

  print(results);
  const failed = results.filter((r) => !r.ok).length;
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
