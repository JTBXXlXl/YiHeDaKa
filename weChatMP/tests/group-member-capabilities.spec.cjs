const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  getRandomValues: ({ length, success }) =>
    success({ randomValues: new Uint8Array(length).fill(7).buffer }),
  request: (input) => {
    global.lastRequest = input;
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        data: { groupId: 'g1', userId: 'u2', capabilities: ['MANAGE_MEMBERS'], capability: 'MANAGE_MEMBERS', enabled: true },
        message: 'success',
      },
    });
  },
};

const {
  capabilityLabel,
  groupMemberCapabilityService,
  hasCapability,
  mapCapabilityError,
} = require('../.test-build/feature-pages/shared/group-member-capabilities.js');
const { AppError } = require('../.test-build/services/http.js');

describe('group member capabilities (M14-FE-02)', () => {
  it('labels known capabilities only', () => {
    assert.equal(capabilityLabel('MANAGE_MEMBERS'), '管理成员');
    assert.equal(capabilityLabel('MANAGE_CATEGORIES'), '管理分组');
    assert.equal(hasCapability(['MANAGE_MEMBERS'], 'MANAGE_MEMBERS'), true);
    assert.equal(hasCapability(['MANAGE_MEMBERS'], 'MANAGE_CATEGORIES'), false);
  });

  it('calls capability list and grant paths', async () => {
    await groupMemberCapabilityService.list('g1', 'u2');
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/members/u2/capabilities'));
    await groupMemberCapabilityService.grant('g1', 'u2', 'MANAGE_MEMBERS');
    assert.equal(global.lastRequest.method, 'PUT');
    assert.ok(global.lastRequest.url.includes('/capabilities/MANAGE_MEMBERS'));
  });

  it('maps capability errors for owner-only grants', () => {
    assert.match(mapCapabilityError(new AppError('x', 'FORBIDDEN')), /圈主/);
    assert.match(mapCapabilityError(new AppError('x', 'CONFLICT')), /有效普通成员/);
  });
});
