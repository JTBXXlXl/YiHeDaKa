const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canEditActivityReminders,
  defaultReminderSettings,
  hasAcceptedSubscription,
  mapWxSubscribeStatus,
  memberReminderHint,
  reminderCopy,
  reminderTriggerHint,
  subscribeResultCopy,
  subscriptionStatusLabel,
  totalAvailableCount,
  mapReminderError,
} = require('../.test-build/services/reminders.js');
const { AppError } = require('../.test-build/services/http.js');

describe('reminders helpers (M15-FE-01)', () => {
  it('defaults both switches on', () => {
    assert.deepEqual(defaultReminderSettings(), {
      systemPushEnabled: true,
      incompleteReminderEnabled: true,
    });
  });

  it('only task owner can edit CHECKIN reminders', () => {
    assert.equal(
      canEditActivityReminders({ type: 'CHECKIN', status: 'PUBLISHED', ownerId: 'u1' }, 'u1'),
      true,
    );
    assert.equal(
      canEditActivityReminders({ type: 'CHECKIN', status: 'PUBLISHED', ownerId: 'u1' }, 'u2'),
      false,
    );
    assert.equal(
      canEditActivityReminders({ type: 'SIGNIN', status: 'PUBLISHED', ownerId: 'u1' }, 'u1'),
      false,
    );
    assert.equal(
      canEditActivityReminders({ type: 'CHECKIN', status: 'ENDED', ownerId: 'u1' }, 'u1'),
      false,
    );
  });

  it('picks trigger copy from dailyEndTime', () => {
    assert.equal(reminderTriggerHint({ dailyEndTime: '21:00' }), reminderCopy.triggerWithEnd);
    assert.equal(reminderTriggerHint(null), reminderCopy.triggerDefault);
  });

  it('maps wx subscribe status and member hints', () => {
    assert.equal(mapWxSubscribeStatus('accept'), 'ACCEPT');
    assert.equal(mapWxSubscribeStatus('acceptWithAlert'), 'ACCEPT');
    assert.equal(mapWxSubscribeStatus('acceptWithAudio'), 'ACCEPT');
    assert.equal(mapWxSubscribeStatus('reject'), 'REJECT');
    assert.equal(subscribeResultCopy('REJECT'), reminderCopy.rejected);
    assert.equal(subscribeResultCopy('ACCEPT'), reminderCopy.subscribed);
    assert.equal(memberReminderHint({ incompleteReminderEnabled: false }), reminderCopy.ownerDisabled);
  });

  it('sums available subscription counts', () => {
    assert.equal(totalAvailableCount({ subscriptions: [] }), 0);
    assert.equal(
      totalAvailableCount({
        subscriptions: [
          { templateId: 'a', grantStatus: 'ACCEPT', availableCount: 2 },
          { templateId: 'b', grantStatus: 'ACCEPT', availableCount: 3 },
        ],
      }),
      5,
    );
  });

  it('requires remaining quota for an accepted one-time subscription', () => {
    assert.equal(hasAcceptedSubscription({ subscriptions: [] }), false);
    assert.equal(
      hasAcceptedSubscription({
        subscriptions: [{ templateId: '', grantStatus: 'ACCEPT', availableCount: 0 }],
      }),
      false,
    );
    assert.equal(hasAcceptedSubscription({
      subscriptions: [{ templateId: '', grantStatus: 'ACCEPT', availableCount: 1 }],
    }), true);
    assert.equal(hasAcceptedSubscription({
      subscriptions: [{ templateId: '', grantStatus: 'REJECT', availableCount: 1 }],
    }), false);
    assert.equal(
      subscriptionStatusLabel({
        subscriptions: [{ templateId: '', grantStatus: 'REJECT', availableCount: 0 }],
      }),
      reminderCopy.unsubscribed,
    );
  });

  it('maps forbidden/not-found errors', () => {
    assert.equal(mapReminderError(new AppError('x', 'FORBIDDEN')), reminderCopy.forbidden);
    assert.equal(mapReminderError(new AppError('x', 'RESOURCE_NOT_FOUND')), reminderCopy.notFound);
  });
});
