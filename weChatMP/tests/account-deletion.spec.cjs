const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { AppError } = require('../.test-build/services/http.js');
const {
  blockerLabel,
  mapAccountDeletionError,
  accountDeletionCopy,
} = require('../.test-build/services/account-deletion.js');

describe('M8-FE-01 account deletion helpers', () => {
  it('maps known blockers to user-facing Chinese labels', () => {
    assert.match(blockerLabel('GROUP_OWNER'), /圈主/);
    assert.match(blockerLabel('GROUP_ADMIN'), /管理员/);
    assert.match(blockerLabel('PLATFORM_ROLE'), /平台运营/);
    assert.match(blockerLabel('OPEN_FEEDBACK_ASSIGNEE'), /工单/);
    assert.match(blockerLabel('UNKNOWN_X'), /UNKNOWN_X/);
  });

  it('exposes irreversible deletion copy distinct from logout', () => {
    assert.match(accountDeletionCopy.entryHint, /不可恢复/);
    assert.match(accountDeletionCopy.confirmBody, /同微信再次登录将创建新账号/);
    assert.equal(accountDeletionCopy.confirmButton, '确认注销');
  });

  it('maps contract error codes', () => {
    assert.equal(
      mapAccountDeletionError(new AppError('blocked', 'ACCOUNT_DELETION_BLOCKED')),
      accountDeletionCopy.blockedTitle,
    );
    assert.equal(
      mapAccountDeletionError(new AppError('gone', 'ACCOUNT_ALREADY_DELETED')),
      '账号已注销',
    );
    assert.match(mapAccountDeletionError(new AppError('net', 'NETWORK_ERROR')), /网络/);
    assert.match(mapAccountDeletionError(new Error('x')), /网络|操作未完成/);
  });
});
