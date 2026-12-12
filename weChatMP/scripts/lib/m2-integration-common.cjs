/**
 * M2 前端本机接口联调公共库。
 */
const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  // M13: CHECKIN 提交 title 必填；旧联调脚本未带 title 时自动补默认值。
  // 负例请显式传 title: '' 或 omitTitle: true。
  let payload = body;
  if (
    method === 'POST' &&
    (path === '/checkins' || /\/makeup-requests\/[^/]+\/submission$/.test(path)) &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    !payload.omitTitle &&
    !Object.prototype.hasOwnProperty.call(payload, 'title')
  ) {
    payload = { title: '联调打卡', ...payload };
  }
  if (payload && typeof payload === 'object' && 'omitTitle' in payload) {
    const { omitTitle: _omit, ...rest } = payload;
    payload = rest;
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const json = await response.json().catch(() => ({}));
      return { status: response.status, json, headers: response.headers };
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

function okEnvelope(json) {
  return json.code === 0 || json.code === '0' || json.code === 'OK';
}

async function login(localId) {
  const nonce = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const code = `local:${localId}.${nonce}`;
  const { status, json } = await api('/auth/wechat-login', {
    method: 'POST',
    body: { code },
  });
  assert(status === 200 || status === 201, `login ${localId} failed: ${status} ${JSON.stringify(json)}`);
  assert(okEnvelope(json), `login envelope: ${JSON.stringify(json)}`);
  return json.data;
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
}

function idem(prefix) {
  // 后端要求 Idempotency-Key 长度足够；补齐稳定后缀。
  return `${prefix}-${Date.now().toString(16)}abcdef12`;
}

function isoIn(hoursFromNow) {
  return new Date(Date.now() + hoursFromNow * 3600 * 1000).toISOString();
}

function checkinRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 1,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: true, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
    },
  };
}

function signinRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 1,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: false, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 0,
    },
  };
}

function createReporter() {
  const results = [];
  return {
    pass(name, detail) {
      results.push({ name, ok: true, soft: false, detail });
    },
    fail(name, detail) {
      results.push({ name, ok: false, soft: false, detail });
    },
    softFail(name, detail) {
      // 已知延期项：计入结果但不导致退出码失败。
      results.push({ name, ok: false, soft: true, detail });
    },
    results() {
      return results;
    },
    print(title) {
      if (title) console.log(`\n=== ${title} ===`);
      for (const item of results) {
        const tag = item.ok ? 'PASS' : item.soft ? 'SOFT' : 'FAIL';
        console.log(`${tag}  ${item.name}  ${item.detail || ''}`);
      }
      const hardFailed = results.filter((item) => !item.ok && !item.soft).length;
      const soft = results.filter((item) => item.soft).length;
      console.log(
        `\n${results.length - hardFailed - soft}/${results.length} passed` +
          (soft ? ` (${soft} soft/deferred)` : ''),
      );
      return hardFailed === 0;
    },
  };
}

async function ensureHealth(reporter) {
  let lastError;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const health = await fetch(`${BASE}/health/live`);
      if (health.ok) {
        reporter.pass('health', await health.text());
        return;
      }
      lastError = new Error(`health not ok: ${health.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(500);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function createGroup(token, body, key) {
  const created = await api('/groups', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body,
  });
  assert(created.status === 201, `create group ${created.status} ${JSON.stringify(created.json)}`);
  return created.json.data;
}

module.exports = {
  BASE,
  api,
  assert,
  okEnvelope,
  login,
  uid,
  idem,
  isoIn,
  checkinRules,
  signinRules,
  createReporter,
  ensureHealth,
  createGroup,
  sleep,
};
