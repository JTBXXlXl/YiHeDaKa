const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  request: (input) => {
    calls.push(input);
    input.success({
      statusCode: 200,
      header: {},
      data: {
        code: 'OK',
        message: 'success',
        data: input.url.includes('create-activity')
          ? { id: 'activity-1', status: 'DRAFT', type: 'CHECKIN', title: '每日阅读', capabilities: { canManage: true, canSubmit: false, canInvite: false, canViewProgress: false } }
          : input.url.includes('template-categories')
            ? { items: [{ id: 'cat-1', code: 'READING', name: '阅读', displayOrder: 1 }] }
            : {
                id: 'tpl-1',
                scope: 'PERSONAL',
                activityType: 'CHECKIN',
                groupId: null,
                categoryId: 'cat-1',
                name: '阅读模板',
                description: null,
                titleTemplate: '每日阅读',
                ruleSnapshot: { timezone: 'Asia/Shanghai', rules: { frequencyType: 'DAILY', dailySubmissionLimit: 1, allowViewOthers: false, contentRule: { text: { enabled: true }, image: { enabled: false }, file: { enabled: false }, minimumContentTypes: 1 } } },
                status: 'ACTIVE',
                version: 1,
                usageCount: 0,
                createdAt: '2026-11-16T00:00:00.000Z',
                updatedAt: '2026-11-16T00:00:00.000Z',
              },
      },
    });
  },
};

const {
  canMaintainTemplate,
  templateScopeLabel,
  validateTemplateInput,
  templateService,
} = require('../.test-build/services/templates.js');

describe('template center contract', () => {
  it('limits maintenance to personal and group scopes', () => {
    assert.equal(canMaintainTemplate('OFFICIAL'), false);
    assert.equal(canMaintainTemplate('PERSONAL'), true);
    assert.equal(canMaintainTemplate('GROUP'), true);
    assert.equal(templateScopeLabel('OFFICIAL'), '官方');
  });

  it('validates personal and group template inputs', () => {
    const base = {
      scope: 'PERSONAL',
      categoryId: 'cat-1',
      activityType: 'CHECKIN',
      name: '阅读模板',
      titleTemplate: '每日阅读',
    };
    assert.equal(validateTemplateInput(base), '');
    assert.match(validateTemplateInput({ ...base, scope: 'OFFICIAL' }), /个人或圈子/);
    assert.match(validateTemplateInput({ ...base, scope: 'GROUP' }), /圈子 ID/);
    assert.match(validateTemplateInput({ ...base, name: '啊' }), /名称/);
  });

  it('lists with filters and creates activities with idempotency key', async () => {
    calls.length = 0;
    await templateService.categories();
    await templateService.list({ scope: 'OFFICIAL', page: 2, activityType: 'CHECKIN' });
    assert.ok(calls[0].url.endsWith('/template-categories'));
    assert.ok(calls[1].url.includes('/activity-templates?'));
    assert.ok(calls[1].url.includes('scope=OFFICIAL'));
    assert.ok(calls[1].url.includes('activityType=CHECKIN'));
    assert.ok(calls[1].url.includes('page=2'));

    calls.length = 0;
    await templateService.createActivity('tpl-1', { title: '每日阅读', targetCheckinDays: 7 }, 'template-use-12345678');
    assert.ok(calls[0].url.endsWith('/activity-templates/tpl-1/create-activity'));
    assert.equal(calls[0].header['Idempotency-Key'], 'template-use-12345678');
    assert.deepEqual(calls[0].data, { title: '每日阅读', targetCheckinDays: 7 });
  });

  it('creates and updates templates through approved routes', async () => {
    calls.length = 0;
    await templateService.create({
      scope: 'PERSONAL',
      categoryId: 'cat-1',
      activityType: 'CHECKIN',
      name: '阅读模板',
      titleTemplate: '每日阅读',
    }, 'template-create-abcdef12');
    assert.ok(calls[0].url.endsWith('/activity-templates'));
    assert.equal(calls[0].header['Idempotency-Key'], 'template-create-abcdef12');

    calls.length = 0;
    await templateService.update('tpl-1', { name: '新名称' });
    assert.ok(calls[0].url.endsWith('/activity-templates/tpl-1/update'));
    assert.equal(calls[0].method, 'POST');
  });

  it('omits retired frequency fields when saving a template and keeps daily time windows', async () => {
    calls.length = 0;
    const rules = { frequencyType: 'WEEKLY', weekdays: [1], monthDays: [1], customDates: ['2026-12-21'],
      dailyStartTime: '08:00', dailyEndTime: '22:00', dailySubmissionLimit: 1,
      allowViewOthers: false, contentRule: { text: { enabled: true }, minimumContentTypes: 1 } };
    await templateService.update('tpl-1', { rules });
    assert.deepEqual(calls[0].data.rules, { dailyStartTime: '08:00', dailyEndTime: '22:00',
      dailySubmissionLimit: 1, allowViewOthers: false, contentRule: rules.contentRule });
    assert.equal(rules.frequencyType, 'WEEKLY');
  });
});
