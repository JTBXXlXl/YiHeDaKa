const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildPlatformMenus,
  canHandleTickets,
  canManageHelp,
  canManagePlatformExports,
  canModerateReports,
  hasAnyPlatformRole,
  normalizePlatformRoles,
  platformCopy,
  platformRoleLabel,
} = require('../.test-build/services/platform.js');

describe('M7-FE-04 platform ops menus', () => {
  it('normalizes roles and hides entry for empty set', () => {
    assert.deepEqual(normalizePlatformRoles({ roles: ['PLATFORM_SUPPORT', 'bogus'] }), [
      'PLATFORM_SUPPORT',
    ]);
    assert.equal(hasAnyPlatformRole([]), false);
    assert.equal(hasAnyPlatformRole(['PLATFORM_MODERATOR']), true);
    assert.equal(platformCopy.entryTitle, '平台运营');
    assert.equal(platformCopy.noPermission, '无权限');
    assert.equal(platformRoleLabel('PLATFORM_SUPER'), '运营超管');
  });

  it('builds role-trimmed menus per PM R6 matrix', () => {
    assert.deepEqual(
      buildPlatformMenus(['PLATFORM_SUPPORT']).map((row) => row.key),
      [],
    );
    assert.deepEqual(
      buildPlatformMenus(['PLATFORM_MODERATOR']).map((row) => row.key),
      ['reports', 'books'],
    );
    assert.deepEqual(
      buildPlatformMenus(['PLATFORM_SUPER']).map((row) => row.key),
      ['reports', 'books', 'help', 'exports'],
    );
    assert.equal(canHandleTickets(['PLATFORM_MODERATOR']), false);
    assert.equal(canModerateReports(['PLATFORM_SUPPORT']), false);
    assert.equal(canManageHelp(['PLATFORM_SUPER']), true);
    assert.equal(canManagePlatformExports(['PLATFORM_SUPPORT']), false);
  });
});
