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
        data: { items: [], page: 1, pageSize: 20, total: 0 },
        message: 'success',
      },
    });
  },
};

const {
  groupService,
  validateGroup,
  validateGroupTags,
  normalizeGroupTags,
  groupMembershipAction,
  membershipActionLabel,
  roleOrPendingLabel,
} = require('../.test-build/services/groups.js');
const { validateOverviewMediaFileIds, activityListQuery } = require('../.test-build/services/activities.js');

describe('M12-FE-02 group profile helpers', () => {
  beforeEach(() => {
    global.lastRequest = undefined;
  });

  it('validates tags length and count', () => {
    assert.equal(validateGroupTags(['阅读', '共学']), '');
    assert.match(validateGroupTags(['a'.repeat(13)]), /1–12/);
    assert.match(validateGroupTags(['1', '2', '3', '4', '5', '6']), /最多 5/);
    assert.deepEqual(normalizeGroupTags([' 阅读 ', '', '阅读', '共学']), ['阅读', '共学']);
  });

  it('validates create group with tags', () => {
    assert.equal(
      validateGroup({
        name: '每日阅读',
        description: '',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
        tags: ['阅读'],
      }),
      '',
    );
  });

  it('maps membership actions and labels', () => {
    assert.equal(groupMembershipAction({ myRole: 'MEMBER' }), 'enter');
    assert.equal(groupMembershipAction({ applicationStatus: 'PENDING', joinPolicy: 'APPROVAL' }), 'pending');
    assert.equal(groupMembershipAction({ joinPolicy: 'DIRECT' }), 'join');
    assert.equal(groupMembershipAction({ joinPolicy: 'APPROVAL' }), 'apply');
    assert.equal(membershipActionLabel('apply'), '申请加入');
    assert.equal(roleOrPendingLabel({ myRole: 'OWNER' }), '圈主');
    assert.equal(roleOrPendingLabel({ applicationStatus: 'PENDING' }), '待审核');
  });

  it('calls search and mine list paths', async () => {
    await groupService.search('阅读', 1, 20);
    assert.ok(String(global.lastRequest.url).includes('/api/v1/groups/search?'));
    assert.ok(String(global.lastRequest.url).includes('q='));
    await groupService.mine(2, 10);
    assert.ok(String(global.lastRequest.url).includes('/api/v1/groups/mine?'));
    assert.ok(String(global.lastRequest.url).includes('page=2'));
  });

  it('patches group update with nullable cover', async () => {
    await groupService.update('g1', { coverFileId: null, tags: ['朗读'] });
    assert.equal(global.lastRequest.method, 'PATCH');
    assert.ok(String(global.lastRequest.url).endsWith('/api/v1/groups/g1'));
    assert.equal(global.lastRequest.data.coverFileId, null);
    assert.deepEqual(global.lastRequest.data.tags, ['朗读']);
  });

  it('validates overview media ids and keeps groupId query', () => {
    assert.equal(validateOverviewMediaFileIds(['a', 'b']), '');
    assert.match(validateOverviewMediaFileIds(Array.from({ length: 12 }, (_, i) => `f${i}`)), /最多 11/);
    assert.ok(activityListQuery(1, 20, undefined, undefined, 'g1').includes('groupId=g1'));
  });
});
