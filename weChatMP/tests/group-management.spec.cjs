const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  request: (input) => {
    global.lastRequest = input;
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        data: { groupId: 'g1', targetUserId: 'u2', memberStatus: 'DISABLED', role: 'MEMBER' },
        message: 'success',
      },
    });
  },
};

const { groupService, validateManagementReason } = require('../.test-build/services/groups.js');

describe('group management contract adapter', () => {
  beforeEach(() => {
    global.lastRequest = undefined;
  });

  it('validates required disable reason length', () => {
    assert.match(validateManagementReason('   ', true), /1–500/);
    assert.match(validateManagementReason('a'.repeat(501), true), /500/);
    assert.equal(validateManagementReason('违反圈规', true), '');
    assert.equal(validateManagementReason('', false), '');
  });

  it('posts disable with reason and optional until', async () => {
    await groupService.disableMember('g1', 'u2', { reason: '刷屏', until: '2026-12-01T00:00:00+08:00' });
    assert.equal(global.lastRequest.method, 'POST');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/members/u2/disable'));
    assert.deepEqual(global.lastRequest.data, { reason: '刷屏', until: '2026-12-01T00:00:00+08:00' });
  });

  it('uses confirm true for transfer and dissolve', async () => {
    await groupService.transferOwner('g1', 'u9');
    assert.equal(global.lastRequest.method, 'POST');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/transfer-owner'));
    assert.deepEqual(global.lastRequest.data, { targetUserId: 'u9', confirm: true });

    await groupService.dissolve('g1');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/dissolve'));
    assert.deepEqual(global.lastRequest.data, { confirm: true });
  });

  it('maps promote, demote, remove, enable and leave paths', async () => {
    await groupService.promoteAdmin('g1', 'u2');
    assert.equal(global.lastRequest.method, 'PUT');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/admins/u2'));

    await groupService.demoteAdmin('g1', 'u2');
    assert.equal(global.lastRequest.method, 'DELETE');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/admins/u2'));

    await groupService.removeMember('g1', 'u2', '长期未参与');
    assert.equal(global.lastRequest.method, 'DELETE');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/members/u2'));
    assert.deepEqual(global.lastRequest.data, { reason: '长期未参与' });

    await groupService.enableMember('g1', 'u2');
    assert.equal(global.lastRequest.method, 'POST');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/members/u2/enable'));

    await groupService.leave('g1');
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups/g1/leave'));
  });

  it('loads management logs for disabled recovery hints', async () => {
    await groupService.managementLogs('g1', 1);
    assert.equal(global.lastRequest.method, 'GET');
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/management-logs?page=1&pageSize=20'));
  });
});
