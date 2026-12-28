const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  getRandomValues: ({ length, success }) => success({ randomValues: new Uint8Array(length).fill(7).buffer }),
  request: (input) => { global.lastRequest = input; input.success({ statusCode: 201, header: {}, data: { code: 'OK', data: { id: 'g1', name: '读书会', memberCount: 1 }, message: 'success' } }); },
};

const {
  groupService,
  validateGroup,
  canManageGroup,
  canViewMembers,
  mapGroupError,
  resolveGroupAccessError,
} = require('../.test-build/services/groups.js');
const { AppError } = require('../.test-build/services/http.js');
const { newIdempotencyKey } = require('../.test-build/utils/idempotency.js');

describe('group contract adapter', () => {
  it('maps private-circle access to invite-required soft state', () => {
    const access = resolveGroupAccessError(new AppError('私有圈子需通过邀请加入', 'GROUP_INVITE_REQUIRED'));
    assert.equal(access.kind, 'invite_required');
    assert.equal(access.title, '需邀请加入');
    assert.equal(access.canRetry, false);
    assert.match(access.message, /邀请/);
    assert.equal(mapGroupError(new AppError('x', 'GROUP_INVITE_REQUIRED')), '该圈子仅能通过邀请加入');
  });

  it('keeps missing circles on the generic not-found path', () => {
    const access = resolveGroupAccessError(new AppError('资源不存在', 'RESOURCE_NOT_FOUND'));
    assert.equal(access.kind, 'not_found');
    assert.equal(access.message, '圈子不存在或无权查看');
    assert.equal(access.canRetry, true);
  });

  it('validates name and description before submission', () => {
    const base = { name: '读书会', description: '', visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false };
    assert.equal(validateGroup(base), '');
    assert.match(validateGroup({ ...base, name: '  ' }), /2–60/);
    assert.match(validateGroup({ ...base, description: 'a'.repeat(501) }), /500/);
  });
  it('restricts management and member directory by role', () => {
    const base = { id: 'g1', name: '读书会', memberCount: 1, visibility: 'PRIVATE' };
    assert.equal(canManageGroup({ ...base, myRole: 'MEMBER' }), false);
    assert.equal(canViewMembers({ ...base, myRole: 'MEMBER', showMemberList: false }), false);
    assert.equal(canViewMembers({ ...base, myRole: 'MEMBER', showMemberList: true }), true);
    assert.equal(canManageGroup({ ...base, myRole: 'ADMIN' }), true);
  });
  it('creates with a valid idempotency key and approved payload', async () => {
    const key = await newIdempotencyKey();
    assert.match(key, /^group-create-[0-9a-f]{32}$/);
    await groupService.create({ name: '读书会', description: '', visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false }, key);
    assert.ok(global.lastRequest.url.endsWith('/api/v1/groups'));
    assert.equal(global.lastRequest.header['Idempotency-Key'], key);
    assert.equal(global.lastRequest.method, 'POST');
  });

  it('lists members with optional search filters for M14-FE-02', async () => {
    await groupService.members('g1', 2, { q: '小明', role: 'MEMBER', categoryId: 'c1' });
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/members?'));
    assert.ok(global.lastRequest.url.includes('page=2'));
    assert.ok(global.lastRequest.url.includes('q=%E5%B0%8F%E6%98%8E'));
    assert.ok(global.lastRequest.url.includes('role=MEMBER'));
    assert.ok(global.lastRequest.url.includes('categoryId=c1'));
  });
});
