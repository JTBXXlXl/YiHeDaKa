const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  PRIVACY_POLICY_BLOCKS,
  PRIVACY_POLICY_META,
} = require('../.test-build/pages/privacy-policy/content.js');

describe('privacy policy content', () => {
  it('exposes meta dates and full article structure', () => {
    assert.equal(PRIVACY_POLICY_META.title, '易合打卡小程序隐私政策');
    assert.match(PRIVACY_POLICY_META.updatedAt, /2026/);
    assert.match(PRIVACY_POLICY_META.effectiveAt, /2026/);
    assert.ok(PRIVACY_POLICY_BLOCKS.length > 15);
    assert.ok(PRIVACY_POLICY_BLOCKS.some((block) => block.type === 'heading' && /第一条/.test(block.text)));
    assert.ok(PRIVACY_POLICY_BLOCKS.some((block) => block.type === 'heading' && /第十条/.test(block.text)));
    assert.ok(
      PRIVACY_POLICY_BLOCKS.some(
        (block) => block.type === 'paragraph' && /个人信息保护联系邮箱/.test(block.text) && /@126\.com/.test(block.text),
      ),
    );
  });

  it('marks sensitive-consent and minors clauses for emphasis', () => {
    const emphasized = PRIVACY_POLICY_BLOCKS.filter((block) => block.emphasis);
    assert.ok(emphasized.some((block) => /单独同意/.test(block.text)));
    assert.ok(emphasized.some((block) => /不满十四周岁/.test(block.text)));
  });

  it('declares microphone audio collection for recording checkin', () => {
    assert.ok(
      PRIVACY_POLICY_BLOCKS.some(
        (block) => block.type === 'paragraph' && /音频信息/.test(block.text) && /麦克风/.test(block.text),
      ),
    );
  });
});
