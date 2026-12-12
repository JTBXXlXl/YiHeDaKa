const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  shouldShowCompletionBadge,
  shouldShowGroupCompletion,
  completionStateLabel,
  completionProgressLabel,
  completionToneClass,
  validateGroupCompletionRule,
  mapCompletionError,
} = require('../.test-build/services/completion.js');
const { AppError } = require('../.test-build/services/http.js');

describe('completion helpers (M14-FE-01)', () => {
  it('hides group completed/incomplete when not configured', () => {
    assert.equal(shouldShowGroupCompletion('NOT_CONFIGURED'), false);
    assert.equal(shouldShowGroupCompletion('INCOMPLETE'), true);
    assert.equal(shouldShowGroupCompletion('COMPLETED'), true);
    assert.equal(shouldShowGroupCompletion('NOT_REQUIRED'), true);
  });

  it('shows task/plan badges for required days only', () => {
    assert.equal(shouldShowCompletionBadge('COMPLETED'), true);
    assert.equal(shouldShowCompletionBadge('INCOMPLETE'), true);
    assert.equal(shouldShowCompletionBadge('NOT_REQUIRED'), true);
    assert.equal(shouldShowCompletionBadge('NOT_CONFIGURED'), false);
  });

  it('labels four states without implying circle completion by default', () => {
    assert.equal(completionStateLabel('COMPLETED', 'TASK'), '今日已完成');
    assert.equal(completionStateLabel('INCOMPLETE', 'PLAN'), '今日未完成');
    assert.equal(completionStateLabel('NOT_REQUIRED', 'PLAN'), '今日无打卡要求');
    assert.equal(completionStateLabel('NOT_CONFIGURED', 'GROUP'), '未配置圈子完成规则');
  });

  it('formats remaining required tasks and task day copy', () => {
    assert.match(
      completionProgressLabel({
        state: 'INCOMPLETE',
        scopeType: 'PLAN',
        requiredTaskCount: 2,
        completedTaskCount: 1,
        validSubmissionCount: 1,
      }),
      /还差 1/,
    );
    assert.match(
      completionProgressLabel({
        state: 'COMPLETED',
        scopeType: 'TASK',
        requiredTaskCount: 0,
        completedTaskCount: 0,
        validSubmissionCount: 3,
      }),
      /计 1 个完成日/,
    );
    assert.match(
      completionProgressLabel({
        state: 'NOT_CONFIGURED',
        scopeType: 'GROUP',
        requiredTaskCount: 0,
        completedTaskCount: 0,
        validSubmissionCount: 0,
      }),
      /圈主启用规则/,
    );
  });

  it('validates group rule and maps errors', () => {
    assert.equal(
      validateGroupCompletionRule({ enabled: true, timezone: 'Asia/Shanghai', taskIds: ['a'] }),
      '',
    );
    assert.match(
      validateGroupCompletionRule({ enabled: true, timezone: 'Asia/Shanghai', taskIds: [] }),
      /至少选择/,
    );
    assert.equal(completionToneClass('COMPLETED'), 'completion--done');
    assert.equal(
      mapCompletionError(new AppError('forbidden', 'FORBIDDEN')),
      '仅圈主可配置圈子完成规则',
    );
  });
});
