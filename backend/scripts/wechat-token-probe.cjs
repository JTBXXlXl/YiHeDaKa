/**
 * Probe WeChat client credential without printing secrets/tokens.
 * Usage: node scripts/wechat-token-probe.cjs
 */
const fs = require('fs');
const path = require('path');

function loadEnv(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

async function main() {
  const env = loadEnv(path.join(__dirname, '..', '.env'));
  const appid = (env.WECHAT_APP_ID || '').trim();
  const secret = (env.WECHAT_APP_SECRET || '').trim();
  const shareEnv = (env.WECHAT_SHARE_ENV_VERSION || 'develop').trim();
  const page = (env.INVITE_PAGE_PATH || 'pages/invite/index').trim();
  console.log(`appid_len=${appid.length} secret_len=${secret.length} env_version=${shareEnv} page=${page}`);
  if (!appid || !secret) {
    console.log('RESULT=MISSING_CREDENTIALS');
    process.exit(1);
  }

  const tokenUrl = new URL('https://api.weixin.qq.com/cgi-bin/token');
  tokenUrl.searchParams.set('grant_type', 'client_credential');
  tokenUrl.searchParams.set('appid', appid);
  tokenUrl.searchParams.set('secret', secret);
  const tokenRes = await fetch(tokenUrl, { signal: AbortSignal.timeout(8000) });
  const tokenBody = await tokenRes.json();
  if (!tokenBody.access_token) {
    console.log(`RESULT=TOKEN_FAIL http=${tokenRes.status} errcode=${tokenBody.errcode} errmsg=${tokenBody.errmsg}`);
    process.exit(1);
  }
  console.log(`RESULT=TOKEN_OK expires_in=${tokenBody.expires_in} token_len=${String(tokenBody.access_token).length}`);

  const linkUrl = new URL('https://api.weixin.qq.com/wxa/generate_urllink');
  linkUrl.searchParams.set('access_token', tokenBody.access_token);
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const linkRes = await fetch(linkUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      path: page,
      query: 'c=probe&ch=probe',
      expire_type: 0,
      expire_time: expire,
      env_version: shareEnv,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const linkBody = await linkRes.json();
  console.log(
    `URL_LINK http=${linkRes.status} errcode=${linkBody.errcode} errmsg=${linkBody.errmsg || ''} has_link=${Boolean(linkBody.url_link)}`,
  );

  const qrUrl = new URL('https://api.weixin.qq.com/wxa/getwxacodeunlimit');
  qrUrl.searchParams.set('access_token', tokenBody.access_token);
  const qrRes = await fetch(qrUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scene: 'probeSceneAlias012345678',
      page,
      check_path: false,
      env_version: shareEnv,
      width: 280,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const contentType = qrRes.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const qrBody = await qrRes.json();
    console.log(`MINI_CODE http=${qrRes.status} errcode=${qrBody.errcode} errmsg=${qrBody.errmsg || ''}`);
  } else {
    const buf = Buffer.from(await qrRes.arrayBuffer());
    const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50;
    console.log(`MINI_CODE http=${qrRes.status} content_type=${contentType} bytes=${buf.length} png=${isPng}`);
  }
}

main().catch((error) => {
  console.error('RESULT=EXCEPTION', error.message);
  process.exit(1);
});
