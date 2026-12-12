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
        data: [{ id: 'c1', name: '早读', created_at: '2026-11-18T00:00:00.000Z', updated_at: '2026-11-18T00:00:00.000Z' }],
        message: 'success',
      },
    });
  },
};

const {
  groupMemberCategoryService,
  normalizeMemberCategory,
  validateCategoryName,
  mapCategoryError,
} = require('../.test-build/services/group-member-categories.js');
const { AppError } = require('../.test-build/services/http.js');

describe('group member categories (M14-FE-02)', () => {
  it('validates category name 1–40 chars', () => {
    assert.equal(validateCategoryName('早读组'), '');
    assert.match(validateCategoryName('  '), /分组名称/);
    assert.match(validateCategoryName('x'.repeat(41)), /40/);
  });

  it('normalizes snake_case category rows', () => {
    const row = normalizeMemberCategory({
      id: 'c1',
      name: '早读',
      created_at: '2026-11-18T00:00:00.000Z',
      updated_at: '2026-11-18T01:00:00.000Z',
    });
    assert.equal(row.id, 'c1');
    assert.equal(row.createdAt, '2026-11-18T00:00:00.000Z');
  });

  it('lists categories via approved path', async () => {
    const items = await groupMemberCategoryService.list('g1');
    assert.ok(global.lastRequest.url.includes('/api/v1/groups/g1/member-categories'));
    assert.equal(items[0].name, '早读');
    assert.equal(items[0].createdAt, '2026-11-18T00:00:00.000Z');
  });

  it('maps category errors without false success', () => {
    assert.match(mapCategoryError(new AppError('x', 'FORBIDDEN')), /无权/);
    assert.match(mapCategoryError(new AppError('x', 'RESOURCE_NOT_FOUND')), /不可见/);
  });
});
