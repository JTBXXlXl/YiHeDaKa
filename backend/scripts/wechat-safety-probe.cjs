/**
 * One-shot probe for WeChat content-safety APIs (SAFE-04).
 * Does not print secrets, tokens, or full openids.
 *
 * Usage:
 *   node scripts/wechat-safety-probe.cjs
 *   WECHAT_PROBE_OPENID=oxxx node scripts/wechat-safety-probe.cjs
 *   WECHAT_PROBE_MEDIA_URL=https://... node scripts/wechat-safety-probe.cjs
 */
'use strict';

require('dotenv').config();
const { createHash } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

const APP_ID = process.env.WECHAT_APP_ID || '';
const APP_SECRET = process.env.WECHAT_APP_SECRET || '';
const MEDIA_URL =
  process.env.WECHAT_PROBE_MEDIA_URL ||
  'https://developers.weixin.qq.com/miniprogram/assets/images/head_global_z_@all.png';
const OUT = join(__dirname, '..', 'docs', 'archive', 'reports', 'm8-wechat-safety-probe-latest.json');

function maskId(value) {
  if (!value || typeof value !== 'string') return null;
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 12);
  return `${value.slice(0, 4)}…(${hash})`;
}

async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { parse_error: true, http_status: response.status, body_len: text.length };
  }
}

async function getToken() {
  if (!APP_ID || !APP_SECRET) {
    return { ok: false, errcode: 'MISSING_CREDENTIALS', errmsg: 'WECHAT_APP_ID/SECRET empty' };
  }
  const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
  url.searchParams.set('grant_type', 'client_credential');
  url.searchParams.set('appid', APP_ID);
  url.searchParams.set('secret', APP_SECRET);
  const data = await readJson(await fetch(url, { signal: AbortSignal.timeout(8000) }));
  if (typeof data.access_token !== 'string') {
    return {
      ok: false,
      errcode: data.errcode ?? 'TOKEN_FAILED',
      errmsg: typeof data.errmsg === 'string' ? data.errmsg : 'no access_token',
    };
  }
  return {
    ok: true,
    access_token: data.access_token,
    expires_in: data.expires_in,
  };
}

async function postApi(token, path, body) {
  const url = new URL(`https://api.weixin.qq.com${path}`);
  url.searchParams.set('access_token', token);
  const data = await readJson(
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    }),
  );
  return {
    errcode: data.errcode ?? null,
    errmsg: typeof data.errmsg === 'string' ? data.errmsg : null,
    suggest: data.result && typeof data.result === 'object' ? data.result.suggest : null,
    label: data.result && typeof data.result === 'object' ? data.result.label : null,
    trace_id: typeof data.trace_id === 'string' ? data.trace_id : null,
    risk_rank: typeof data.risk_rank === 'number' ? data.risk_rank : null,
    raw_keys: Object.keys(data).sort(),
  };
}

async function resolveOpenid() {
  if (process.env.WECHAT_PROBE_OPENID) return process.env.WECHAT_PROBE_OPENID;
  try {
    const { PrismaClient } = require('@prisma/client');
    const db = new PrismaClient();
    try {
      const user = await db.user.findFirst({
        where: {
          status: 'ACTIVE',
          NOT: { openid: { startsWith: 'local_' } },
        },
        orderBy: { updatedAt: 'desc' },
        select: { openid: true, updatedAt: true },
      });
      return user?.openid || null;
    } finally {
      await db.$disconnect();
    }
  } catch (error) {
    return null;
  }
}

function verdictFor(name, result) {
  if (!result) return 'NOT_RUN';
  const code = result.errcode;
  if (code === 0) return 'USABLE';
  if (code === 48001) return 'UNAUTHORIZED_ON_ACCOUNT';
  if (code === 45009 || code === 44991) return 'QUOTA_EXCEEDED';
  if (code === 61010) return 'NEEDS_RECENT_USER_VISIT';
  if (code === 40003 || code === 43104) return 'OPENID_INVALID_OR_MISMATCH';
  if (code === 9410009) return 'TEST_QUOTA_EXHAUSTED';
  if (code === 61080) return 'SERVICE_UNAVAILABLE';
  if (typeof code === 'number') return `ERROR_${code}`;
  return 'FAILED';
}

async function main() {
  const startedAt = new Date().toISOString();
  const tokenResult = await getToken();
  const report = {
    startedAt,
    finishedAt: null,
    appIdMasked: maskId(APP_ID),
    contentSafetyMode: process.env.WECHAT_CONTENT_SAFETY_MODE || '(default off)',
    token: {
      ok: tokenResult.ok,
      errcode: tokenResult.ok ? 0 : tokenResult.errcode,
      errmsg: tokenResult.ok ? 'ok' : tokenResult.errmsg,
      expires_in: tokenResult.ok ? tokenResult.expires_in : null,
    },
    openidMasked: null,
    probes: {},
    verdicts: {},
    notes: [],
  };

  if (!tokenResult.ok) {
    report.verdicts.access_token = 'FAILED';
    report.verdicts.msg_sec_check = 'BLOCKED';
    report.verdicts.media_check_async = 'BLOCKED';
    report.verdicts.getuserriskrank = 'BLOCKED';
    report.notes.push('Cannot probe APIs without a valid access_token.');
    report.finishedAt = new Date().toISOString();
    writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 1;
    return;
  }

  report.verdicts.access_token = 'USABLE';
  const openid = await resolveOpenid();
  report.openidMasked = maskId(openid);
  if (!openid) {
    report.notes.push(
      'No WECHAT_PROBE_OPENID and no non-local user openid in DB; skipped user-bound probes.',
    );
    report.verdicts.msg_sec_check = 'BLOCKED';
    report.verdicts.media_check_async = 'BLOCKED';
    report.verdicts.getuserriskrank = 'BLOCKED';
    report.finishedAt = new Date().toISOString();
    writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 2;
    return;
  }

  const token = tokenResult.access_token;
  report.probes.msg_sec_check = await postApi(token, '/wxa/msg_sec_check', {
    version: 2,
    openid,
    scene: 1,
    content: '你好，这是一条内容安全联调测试文本。',
  });
  report.verdicts.msg_sec_check = verdictFor('msg_sec_check', report.probes.msg_sec_check);

  report.probes.media_check_async = await postApi(token, '/wxa/media_check_async', {
    version: 2,
    openid,
    scene: 1,
    media_type: 2,
    media_url: MEDIA_URL,
  });
  report.verdicts.media_check_async = verdictFor(
    'media_check_async',
    report.probes.media_check_async,
  );

  report.probes.getuserriskrank = await postApi(token, '/wxa/getuserriskrank', {
    appid: APP_ID,
    openid,
    scene: 2,
    client_ip: '127.0.0.1',
    is_test: true,
  });
  report.verdicts.getuserriskrank = verdictFor('getuserriskrank', report.probes.getuserriskrank);

  if (report.verdicts.msg_sec_check === 'NEEDS_RECENT_USER_VISIT') {
    report.notes.push(
      'msg_sec_check returned 61010: openid must have visited the mini program within ~2 hours.',
    );
  }
  if (report.verdicts.media_check_async === 'USABLE') {
    report.notes.push(
      'media_check_async accepted the job (trace_id). Final pass/risky/review still needs message-push callback.',
    );
  }
  if (report.verdicts.getuserriskrank === 'UNAUTHORIZED_ON_ACCOUNT') {
    report.notes.push('getuserriskrank needs account capability enablement in MP admin.');
  }

  report.finishedAt = new Date().toISOString();
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  const failed = Object.values(report.verdicts).some((v) => v === 'FAILED' || v === 'BLOCKED');
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.name : 'UNKNOWN',
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
