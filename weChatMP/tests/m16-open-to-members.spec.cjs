const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  isInviteOnlyParticipation,
  openToMembersCopy,
  participationListHint,
  participationModeLabel,
} = require('../.test-build/services/activities.js');

describe('M16 openToMembers helpers', () => {
  it('labels invite-only vs open for group activities only', () => {
    assert.equal(participationModeLabel({ groupId: null, openToMembers: true }), '');
    assert.equal(participationModeLabel({ groupId: 'g1', openToMembers: true }), openToMembersCopy.detailOpen);
    assert.equal(participationModeLabel({ groupId: 'g1', openToMembers: false }), openToMembersCopy.detailClosed);
    assert.equal(isInviteOnlyParticipation({ groupId: 'g1', openToMembers: false }), true);
    assert.equal(isInviteOnlyParticipation({ groupId: 'g1', openToMembers: true }), false);
    assert.equal(isInviteOnlyParticipation({ groupId: '', openToMembers: false }), false);
  });

  it('list hints only for closed group tasks', () => {
    assert.equal(participationListHint({ groupId: 'g1', openToMembers: false }), '仅受邀');
    assert.equal(participationListHint({ groupId: 'g1', openToMembers: true }), '');
    assert.equal(participationListHint({ groupId: null, openToMembers: false }), '');
  });
});
