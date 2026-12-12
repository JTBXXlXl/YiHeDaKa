const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  CURRENT_GUIDE_VERSION,
  GUIDE_STEPS,
  helpCopy,
  shouldShowOnboarding,
} = require('../.test-build/services/help.js');

describe('M7-FE-01 help and guide helpers', () => {
  it('ships five guide steps at version 1 without infinite-push copy', () => {
    assert.equal(CURRENT_GUIDE_VERSION, 1);
    assert.equal(GUIDE_STEPS.length, 5);
    assert.equal(GUIDE_STEPS[0].title, '欢迎使用 EasyHe');
    assert.equal(GUIDE_STEPS[4].step, 5);
    assert.doesNotMatch(GUIDE_STEPS.map((s) => s.body).join(''), /无限推送|无限提醒/);
    assert.match(helpCopy.emptySearch, /意见反馈/);
  });

  it('respects shouldShow from server and version gap', () => {
    assert.equal(
      shouldShowOnboarding({
        currentGuideVersion: 1,
        guideVersion: null,
        guideStatus: null,
        shouldShow: true,
      }),
      true,
    );
    assert.equal(
      shouldShowOnboarding({
        currentGuideVersion: 1,
        guideVersion: 1,
        guideStatus: 'COMPLETED',
        shouldShow: false,
      }),
      false,
    );
  });
});
