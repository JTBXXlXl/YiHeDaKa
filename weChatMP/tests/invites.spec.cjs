const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '', setStorageSync: () => undefined, removeStorageSync: () => undefined,
  request: (input) => { calls.push(input); input.success({ statusCode: 200, header: {}, data: { code: 'OK', message: 'success', data: { status: 'PENDING' } } }); },
};
const { inviteService, parseInviteOptions, canJoinInvite, inviteStatusText } = require('../.test-build/services/invites.js');

describe('invite flow contract', () => {
  it('parses card and mini-code context without persisting credentials', () => {
    const code = 'a'.repeat(43);
    assert.deepEqual(parseInviteOptions({ c: code, ch: 'channel-1' }), { code, channelId: 'channel-1' });
    assert.deepEqual(parseInviteOptions({ code, ch: 'channel-1' }), { code, channelId: 'channel-1' });
    assert.deepEqual(parseInviteOptions({ scene: 'b'.repeat(22) }), { scene: 'b'.repeat(22) });
    assert.equal(parseInviteOptions({ c: 'short' }), null);
  });
  it('shows terminal and pending states without another join action', () => {
    assert.equal(canJoinInvite('ACTIVE'), true);
    for (const status of ['PENDING', 'REJECTED', 'EXPIRED', 'REVOKED', 'EXHAUSTED', 'UNAVAILABLE']) {
      assert.equal(canJoinInvite(status), false);
      assert.ok(inviteStatusText(status).length > 0);
    }
  });
  it('sends code and channel only in the join body', async () => {
    calls.length = 0;
    const code = 'a'.repeat(43);
    await inviteService.join({ code, channelId: 'channel-1' });
    assert.ok(calls[0].url.endsWith('/api/v1/invites/join'));
    assert.equal(calls[0].url.includes(code), false);
    assert.deepEqual(calls[0].data, { code, channelId: 'channel-1' });
  });
  it('uses scene-specific resolve and join routes', async () => {
    calls.length = 0;
    const scene = 'b'.repeat(22);
    await inviteService.resolve({ scene });
    await inviteService.join({ scene });
    assert.ok(calls[0].url.endsWith('/invites/resolve-scene'));
    assert.ok(calls[1].url.endsWith('/invites/join-scene'));
  });
  it('requests poster carrier config with invite code in body only', async () => {
    calls.length = 0;
    const code = 'c'.repeat(43);
    global.wx.request = (input) => {
      calls.push(input);
      input.success({
        statusCode: 200,
        header: {},
        data: {
          code: 'OK',
          message: 'success',
          data: {
            inviteId: 'invite-1',
            channelId: 'ch-1',
            title: '学习圈',
            subtitle: '扫码加入学习活动',
            size: { width: 750, height: 1200 },
            qrAssetPath: '/api/v1/invites/assets/asset123asset123asset123asset12',
            assetExpiresAt: new Date(Date.now() + 600000).toISOString(),
            inviteExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          },
        },
      });
    };
    const poster = await inviteService.poster('invite-1', code);
    assert.ok(calls[0].url.endsWith('/invites/invite-1/carriers/poster'));
    assert.equal(calls[0].url.includes(code), false);
    assert.deepEqual(calls[0].data, { code });
    assert.equal(poster.size.width, 750);
    assert.ok(poster.qrAssetPath.includes('/invites/assets/'));
  });
});

