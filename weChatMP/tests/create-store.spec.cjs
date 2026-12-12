const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../.test-build/stores/create-store.js');

describe('createStore', () => {
  it('merges state patches and stops notifying after unsubscribe', () => {
    const store = createStore({ isOnline: true, count: 0 });
    const states = [];
    const unsubscribe = store.subscribe((state) => states.push({ ...state }));

    store.setState({ count: 1 });

    assert.deepEqual(store.getState(), { isOnline: true, count: 1 });
    assert.deepEqual(states, [
      { isOnline: true, count: 0 },
      { isOnline: true, count: 1 },
    ]);

    unsubscribe();
    store.setState({ count: 2 });
    assert.equal(states.length, 2);
  });
});
