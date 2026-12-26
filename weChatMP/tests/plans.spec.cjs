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
        data: { id: 'p1', items: [], page: 1, pageSize: 20, total: 0 },
        message: 'success',
      },
    });
  },
};

const {
  allowedPlanTransitions,
  mapPlanError,
  planService,
  planStatusLabel,
  validatePlan,
} = require('../.test-build/services/plans.js');

describe('M12-FE-03 plan helpers', () => {
  beforeEach(() => {
    global.lastRequest = undefined;
  });

  it('validates plan create fields', () => {
    assert.equal(
      validatePlan({ name: '十一月共读', startDate: '2026-11-01', timezone: 'Asia/Shanghai' }),
      '',
    );
    assert.match(validatePlan({ name: '一', startDate: '2026-11-01' }), /2–60/);
    assert.match(validatePlan({ name: '有效名称', startDate: '2026-02-30' }), /开始日期/);
    assert.match(
      validatePlan({ name: '有效名称', startDate: '2026-11-10', endDate: '2026-11-01' }),
      /结束日期不能早于/,
    );
  });

  it('maps status labels and lifecycle transitions', () => {
    assert.equal(planStatusLabel('DRAFT'), '草稿');
    assert.equal(planStatusLabel('PUBLISHED'), '进行中');
    assert.deepEqual(allowedPlanTransitions('DRAFT'), ['publish']);
    assert.deepEqual(allowedPlanTransitions('PUBLISHED'), ['end']);
    assert.deepEqual(allowedPlanTransitions('ENDED'), ['archive']);
    assert.deepEqual(allowedPlanTransitions('ARCHIVED'), []);
  });

  it('maps plan API errors without implying circle completion', () => {
    assert.match(mapPlanError({ code: 'RESOURCE_NOT_FOUND' }), /不存在|无权/);
    assert.match(mapPlanError({ code: 'FORBIDDEN' }), /权限/);
    assert.match(mapPlanError({ code: 'VALIDATION_FAILED', message: 'SIGNIN not allowed' }), /打卡活动可加入计划/);
    assert.match(mapPlanError({ code: 'VALIDATION_FAILED', message: 'window overlap' }), /重叠/);
  });

  it('calls list/create/bind paths used by plan pages', async () => {
    await planService.list('g1', 1, 20);
    assert.ok(String(global.lastRequest.url).includes('/api/v1/groups/g1/plans?'));
    await planService.create('g1', { name: '计划', startDate: '2026-11-01' }, 'key-1');
    assert.equal(global.lastRequest.method, 'POST');
    assert.equal(global.lastRequest.header['Idempotency-Key'], 'key-1');
    await planService.bind('p1', 'a1', true);
    assert.equal(global.lastRequest.data.requiredInPlan, false);
    assert.ok(String(global.lastRequest.url).endsWith('/api/v1/plans/p1/tasks/a1/bind'));
    await planService.setRequired('p1', 'a1', false);
    assert.equal(global.lastRequest.data.requiredInPlan, false);
    assert.ok(String(global.lastRequest.url).endsWith('/api/v1/plans/p1/tasks/a1/required'));
    await planService.unbind('p1', 'a1');
    assert.ok(String(global.lastRequest.url).endsWith('/api/v1/plans/p1/tasks/a1/unbind'));
    await planService.transition('p1', 'publish');
    assert.ok(String(global.lastRequest.url).endsWith('/api/v1/plans/p1/publish'));
  });
});
