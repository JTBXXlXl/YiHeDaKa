const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  SERVICE_AGREEMENT_BLOCKS,
  SERVICE_AGREEMENT_META,
} = require('../.test-build/pages/service-agreement/content.js');

describe('service agreement content', () => {
  it('exposes meta dates and full article structure', () => {
    assert.equal(SERVICE_AGREEMENT_META.title, '易合打卡小程序服务协议');
    assert.match(SERVICE_AGREEMENT_META.updatedAt, /2026/);
    assert.match(SERVICE_AGREEMENT_META.effectiveAt, /2026/);
    assert.ok(SERVICE_AGREEMENT_BLOCKS.length > 20);
    assert.ok(SERVICE_AGREEMENT_BLOCKS.some((block) => block.type === 'heading' && /第一条/.test(block.text)));
    assert.ok(SERVICE_AGREEMENT_BLOCKS.some((block) => block.type === 'heading' && /第十四条/.test(block.text)));
    assert.ok(
      SERVICE_AGREEMENT_BLOCKS.some(
        (block) => block.type === 'paragraph' && /客服邮箱/.test(block.text) && /@126\.com/.test(block.text),
      ),
    );
    assert.equal(
      SERVICE_AGREEMENT_BLOCKS.some((block) => block.type === 'signature'),
      false,
    );
  });

  it('keeps key liability clauses marked for emphasis', () => {
    const emphasized = SERVICE_AGREEMENT_BLOCKS.filter((block) => block.type === 'paragraph' && block.emphasis);
    assert.ok(emphasized.some((block) => /争议管辖/.test(block.text)));
    assert.ok(emphasized.some((block) => /不满十四周岁/.test(block.text)));
    assert.ok(emphasized.some((block) => /不构成任何形式的医疗/.test(block.text)));
  });
});
