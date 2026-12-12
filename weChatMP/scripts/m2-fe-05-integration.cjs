/**
 * M2-FE-05 海报素材本机接口联调（真机相册仍需手工）。
 * 用法：node scripts/m2-fe-05-integration.cjs
 */
const {
  BASE,
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  createGroup,
  okEnvelope,
} = require('./lib/m2-integration-common.cjs');

async function main() {
  const r = createReporter();
  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M2-FE-05') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('fe05-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M2-FE-05') ? 0 : 1);
  }

  let inviteId = '';
  let inviteCode = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'FE05海报联调圈',
        visibility: 'PRIVATE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
      idem('fe05-group'),
    );
    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'GROUP', targetId: group.id, maxUses: 5 },
    });
    assert(invite.status === 201, `invite ${invite.status} ${JSON.stringify(invite.json)}`);
    inviteId = invite.json.data.id;
    inviteCode = invite.json.data.code;
    r.pass('create-invite', inviteId);
  } catch (error) {
    r.fail('setup', error.message);
    process.exit(r.print('M2-FE-05') ? 0 : 1);
  }

  try {
    const poster = await api(`/invites/${inviteId}/carriers/poster`, {
      method: 'POST',
      token: owner.accessToken,
      body: { code: inviteCode, channelCode: 'fe05_poster' },
    });
    assert(poster.status === 200 && okEnvelope(poster.json), `poster ${poster.status} ${JSON.stringify(poster.json)}`);
    const data = poster.json.data;
    assert(data.qrAssetPath, 'qrAssetPath missing');
    assert(data.size?.width && data.size?.height, 'poster size missing');
    r.pass('carrier-poster', `qr=${data.qrAssetPath} ${data.size.width}x${data.size.height}`);

    const origin = BASE.replace(/\/api\/v1$/, '');
    const assetUrl = `${origin}${data.qrAssetPath}`;
    const assetRes = await fetch(assetUrl, {
      headers: { Authorization: `Bearer ${owner.accessToken}` },
    });
    const buf = Buffer.from(await assetRes.arrayBuffer());
    const jpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const png = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50;
    assert(assetRes.ok, `asset http ${assetRes.status}`);
    assert(jpeg || png, 'unexpected image magic');
    r.pass(
      'asset-download',
      `ct=${assetRes.headers.get('content-type')} bytes=${buf.length} kind=${jpeg ? 'jpeg' : 'png'}`,
    );

    const expiredGuess = await fetch(`${origin}/api/v1/invites/assets/00000000000000000000000000000000`, {
      headers: { Authorization: `Bearer ${owner.accessToken}` },
    });
    assert(
      expiredGuess.status === 404 || expiredGuess.status === 410 || expiredGuess.status === 403,
      `invalid asset expected 404/410/403 got ${expiredGuess.status}`,
    );
    r.pass('asset-invalid', String(expiredGuess.status));

    r.softFail('album-save-device', 'requires iOS/Android 真机手工验收');
  } catch (error) {
    r.fail('poster-asset', error.message);
  }

  process.exit(r.print('M2-FE-05') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
