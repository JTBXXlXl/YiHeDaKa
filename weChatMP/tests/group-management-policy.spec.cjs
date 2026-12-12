const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  allowedManagementActions,
  canManageCategories,
  canManageMembers,
  disabledMembersFromLogs,
  mergeManagedMembers,
  roleLabel,
} = require('../.test-build/feature-pages/shared/group-management-policy.js');

describe('group management permissions', () => {
  const group = { id: 'g1', name: '学习圈', visibility: 'PRIVATE', memberCount: 3, status: 'ACTIVE' };
  const member = { userId: 'u2', role: 'MEMBER', status: 'ACTIVE', joinedAt: '' };
  it('limits owner, admin and member controls', () => {
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'OWNER' }), ['dissolve']);
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'ADMIN' }), ['leave']);
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'OWNER' }, member, 'u1'), [
      'transfer',
      'disable',
      'remove',
    ]);
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'ADMIN' }, member, 'u1'), [
      'disable',
      'remove',
    ]);
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'MEMBER' }, member, 'u1'), []);
  });
  it('allows delegated MEMBER with MANAGE_MEMBERS to disable or remove', () => {
    const caps = { capabilities: ['MANAGE_MEMBERS'] };
    assert.deepEqual(
      allowedManagementActions({ ...group, myRole: 'MEMBER' }, member, 'u1', caps),
      ['disable', 'remove'],
    );
    assert.deepEqual(
      allowedManagementActions(
        { ...group, myRole: 'MEMBER' },
        { ...member, status: 'DISABLED' },
        'u1',
        caps,
      ),
      ['restore', 'remove'],
    );
    assert.deepEqual(
      allowedManagementActions(
        { ...group, myRole: 'MEMBER' },
        { ...member, role: 'ADMIN' },
        'u1',
        caps,
      ),
      [],
    );
  });
  it('gates category management by role or MANAGE_CATEGORIES', () => {
    assert.equal(canManageCategories({ ...group, myRole: 'OWNER' }), true);
    assert.equal(canManageCategories({ ...group, myRole: 'MEMBER' }), false);
    assert.equal(
      canManageCategories({ ...group, myRole: 'MEMBER' }, ['MANAGE_CATEGORIES']),
      true,
    );
    assert.equal(canManageMembers({ ...group, myRole: 'MEMBER' }, ['MANAGE_MEMBERS']), true);
  });
  it('does not offer self, owner or dissolved group management', () => {
    assert.deepEqual(allowedManagementActions({ ...group, myRole: 'OWNER' }, member, 'u2'), []);
    assert.deepEqual(
      allowedManagementActions({ ...group, myRole: 'ADMIN' }, { ...member, role: 'OWNER' }, 'u1'),
      [],
    );
    assert.deepEqual(
      allowedManagementActions({ ...group, status: 'DISSOLVED', myRole: 'OWNER' }, member, 'u1'),
      [],
    );
  });
  it('shows recovery only for disabled members', () => {
    assert.deepEqual(
      allowedManagementActions({ ...group, myRole: 'ADMIN' }, { ...member, status: 'DISABLED' }, 'u1'),
      ['restore', 'remove'],
    );
  });
  it('reconstructs disabled members from newest management logs', () => {
    const disabled = disabledMembersFromLogs([
      {
        id: '1',
        targetUserId: 'u3',
        action: 'MEMBER_ENABLED',
        requestId: 'r1',
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        id: '2',
        targetUserId: 'u2',
        action: 'MEMBER_DISABLED',
        requestId: 'r2',
        createdAt: '2026-11-14T09:00:00.000Z',
      },
      {
        id: '3',
        targetUserId: 'u2',
        action: 'MEMBER_ENABLED',
        requestId: 'r3',
        createdAt: '2026-11-14T08:00:00.000Z',
      },
      {
        id: '4',
        targetUserId: 'u4',
        action: 'MEMBER_REMOVED',
        requestId: 'r4',
        createdAt: '2026-11-14T07:00:00.000Z',
      },
    ]);
    assert.deepEqual(
      disabled.map((item) => item.userId),
      ['u2'],
    );
    assert.equal(disabled[0].status, 'DISABLED');
  });
  it('merges active directory with disabled recoveries without duplicates', () => {
    const active = [{ userId: 'u1', role: 'OWNER', status: 'ACTIVE', joinedAt: '' }];
    const disabled = [
      { userId: 'u1', role: 'MEMBER', status: 'DISABLED', joinedAt: '' },
      { userId: 'u2', role: 'MEMBER', status: 'DISABLED', joinedAt: '' },
    ];
    assert.deepEqual(
      mergeManagedMembers(active, disabled).map((item) => item.userId),
      ['u1', 'u2'],
    );
  });
  it('maps role labels for display', () => {
    assert.equal(roleLabel('OWNER'), '圈主');
    assert.equal(roleLabel('ADMIN'), '管理员');
  });
});
