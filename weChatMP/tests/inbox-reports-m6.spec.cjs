const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  inboxKindLabel,
  inboxMessageSummary,
} = require('../.test-build/services/inbox.js');
const {
  isHiddenContent,
  reportCopy,
  reportReasonLabel,
  reportStatusLabel,
} = require('../.test-build/services/content-reports.js');

describe('M6-FE-03 Phase B inbox/report helpers', () => {
  it('shows the circle, activity and distinct role changes', () => {
    const summary = kind => inboxMessageSummary({kind, groupName:'读书会', activityTitle:'晨读'});
    assert.equal(summary('GROUP_ACTIVITY'), '「读书会」发布了新活动「晨读」');
    assert.equal(summary('GROUP_ADMIN_GRANTED'), '你已成为「读书会」的管理员');
    assert.match(summary('GROUP_ADMIN_REVOKED'), /已取消/);
    assert.match(summary('GROUP_OWNER_GRANTED'), /已成为「读书会」的圈主/);
    assert.match(summary('GROUP_OWNER_SENT'), /普通成员/);
    assert.equal(inboxMessageSummary({kind:'GROUP_ACTIVITY'}), '该活动已不可查看');
  });
  it('summarizes inbox kinds without sensitive body', () => {
    assert.equal(inboxKindLabel('LIKE_SUMMARY'), '点赞汇总');
    assert.equal(
      inboxMessageSummary({
        id: '1',
        kind: 'LIKE_SUMMARY',
        itemCount: 3,
        actorName: '小明',
        createdAt: '2026-11-19T00:00:00.000Z',
      }),
      '小明等 3 人给你的打卡点了赞',
    );
    assert.equal(
      inboxMessageSummary({ id: 'like', kind: 'LIKE_SUMMARY', itemCount: 1, actorName: '小明', createdAt: '2026-11-19T00:00:00.000Z' }),
      '小明给你的打卡点了个赞',
    );
    assert.equal(
      inboxMessageSummary({ id: 'comment', kind: 'COMMENT', actorName: '小红', createdAt: '2026-11-19T00:00:00.000Z' }),
      '小红评论了你的打卡',
    );
    assert.equal(
      inboxMessageSummary({ id: 'review', kind: 'REVIEW', actorName: '圈主', createdAt: '2026-11-19T00:00:00.000Z' }),
      '圈主点评了你的打卡',
    );
    assert.equal(
      inboxMessageSummary({ id: 'reply', kind: 'REPLY', actorName: '小王', createdAt: '2026-11-19T00:00:00.000Z' }),
      '小王回复了你的评论',
    );
    assert.equal(
      inboxMessageSummary({
        id: '2',
        kind: 'REPORT_RESULT',
        createdAt: '2026-11-19T00:00:00.000Z',
      }),
      '你的举报已有处理结果',
    );
    assert.equal(inboxKindLabel('FILE_REVIEW_REJECTED'), '内容未通过');
    assert.equal(
      inboxMessageSummary({
        id: '3', kind: 'FILE_REVIEW_DELAYED', fileCategory: 'IMAGE',
        createdAt: '2026-11-26T00:00:00.000Z',
      }),
      '您发布的图片还在处理中，暂时仅自己可见，请稍后再看',
    );
  });

  it('maps report labels and hidden placeholder', () => {
    assert.equal(reportStatusLabel('OPEN'), '待处理');
    assert.equal(reportReasonLabel('SPAM'), '垃圾广告');
    assert.equal(reportCopy.success, '已提交，我们会尽快处理');
    assert.equal(isHiddenContent('已屏蔽'), true);
    assert.equal(isHiddenContent('内容已屏蔽'), false);
    assert.equal(isHiddenContent('正常评论'), false);
  });
});
