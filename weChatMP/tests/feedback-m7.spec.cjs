const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  FEEDBACK_CATEGORIES,
  canCancelTicket,
  canReopenTicket,
  canReplyTicket,
  displayContactPhone,
  feedbackCopy,
  isUserVisibleMessage,
  maskContactPhone,
  validateCreateFeedbackInput,
  validateReopenReason,
  validateReplyInput,
} = require('../.test-build/services/feedback.js');

describe('M7-FE-02 feedback tickets', () => {
  it('ships six categories and PM copy for success/empty/waiting', () => {
    assert.equal(FEEDBACK_CATEGORIES.length, 6);
    assert.deepEqual(
      FEEDBACK_CATEGORIES.map((row) => row.value),
      ['CHECKIN_UPLOAD', 'BUG', 'ACCOUNT', 'REMINDER_NOTIFY', 'PRIVACY_SAFETY', 'OTHER'],
    );
    assert.match(feedbackCopy.success, /已提交/);
    assert.equal(feedbackCopy.emptyList, '还没有反馈记录');
    assert.match(feedbackCopy.waitingUser, /等待你的补充/);
  });

  it('gates actions by ticket status', () => {
    assert.equal(canCancelTicket('OPEN'), true);
    assert.equal(canCancelTicket('IN_PROGRESS'), false);
    assert.equal(canReplyTicket('WAITING_USER'), true);
    assert.equal(canReplyTicket('CLOSED'), false);
    assert.equal(canReopenTicket('RESOLVED'), true);
    assert.equal(canReopenTicket('OPEN'), false);
  });

  it('masks contact phone and hides internal staff notes', () => {
    assert.equal(maskContactPhone('13800138000'), '****8000');
    assert.equal(
      displayContactPhone({ contactPhoneMasked: '****1234', contactPhone: '13800138000' }),
      '****1234',
    );
    assert.equal(displayContactPhone({ contactPhone: '13912345678' }), '****5678');
    assert.equal(isUserVisibleMessage({ senderType: 'STAFF' }), true);
    assert.equal(isUserVisibleMessage({ senderType: 'STAFF_INTERNAL' }), false);
  });

  it('validates create / reply / reopen inputs', () => {
    assert.match(
      validateCreateFeedbackInput({
        category: 'BUG',
        subject: '',
        description: 'x',
      }),
      /标题/,
    );
    assert.equal(
      validateCreateFeedbackInput({
        category: 'OTHER',
        subject: '建议',
        description: '希望增加深色模式',
        attachmentFileIds: ['a', 'b', 'c'],
      }),
      '',
    );
    assert.match(
      validateCreateFeedbackInput({
        category: 'BUG',
        subject: '崩溃',
        description: '复现步骤',
        attachmentFileIds: ['1', '2', '3', '4'],
      }),
      /最多 3/,
    );
    assert.match(validateReplyInput(''), /补充/);
    assert.match(validateReopenReason(''), /重开/);
  });
});
