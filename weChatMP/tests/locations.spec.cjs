const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  hasPreciseCoordinates,
  locationReady,
  locationSourceLabel,
  normalizeLocation,
  presentLocation,
  roundCoordinate,
} = require('../.test-build/services/locations.js');

const input = {
  latitude: 23.12911,
  longitude: 113.264385,
  name: '旧地点',
  address: '旧地址',
  source: 'CHOOSE_LOCATION',
  capturedAt: '2026-11-16T08:00:00+08:00',
};

describe('M3-FE-03 location contract', () => {
  it('rounds coordinates to NUMERIC(10,7) and keeps snapshot independent of later edits', () => {
    assert.equal(roundCoordinate(23.12345678), 23.1234568);
    const original = structuredClone(input);
    const snapshot = normalizeLocation(original, new Date('2026-11-16T01:00:00Z'));
    original.address = '当前搜索结果';
    assert.equal(snapshot.address, '旧地址');
    assert.equal(snapshot.capturedAt, new Date(input.capturedAt).toISOString());
  });

  it('desensitizes ordinary members and exposes precise fields to owner/activity owner', () => {
    const snapshot = normalizeLocation(input, new Date('2026-11-16T01:00:00Z'));
    const ordinary = presentLocation(snapshot, {
      isOwner: false,
      isActivityOwner: false,
      canViewSubmission: true,
    });
    assert.equal(ordinary.name, '旧地点');
    assert.equal(hasPreciseCoordinates(ordinary), false);
    assert.equal('latitude' in ordinary, false);
    assert.equal('longitude' in ordinary, false);
    assert.equal('address' in ordinary, false);
    assert.equal('accuracyMeters' in ordinary, false);

    const owner = presentLocation(snapshot, {
      isOwner: true,
      isActivityOwner: false,
      canViewSubmission: true,
    });
    assert.equal(hasPreciseCoordinates(owner), true);
    assert.equal(owner.latitude, snapshot.latitude);

    assert.throws(() =>
      presentLocation(snapshot, {
        isOwner: false,
        isActivityOwner: false,
        canViewSubmission: false,
      }),
    );
  });

  it('rejects invalid coordinates, precision, source, and future capture time', () => {
    const now = new Date('2026-11-16T01:00:00Z');
    for (const change of [
      { latitude: 91 },
      { longitude: -181 },
      { latitude: 23.12345678 },
      { source: 'SEARCH_RESULT' },
      { capturedAt: '2026-11-16T02:00:00Z' },
    ]) {
      assert.throws(() => normalizeLocation({ ...input, ...change }, now));
    }
  });

  it('computes draft ready state for required vs optional location', () => {
    const snapshot = normalizeLocation(input, new Date('2026-11-16T01:00:00Z'));
    assert.equal(locationReady({ enabled: false, required: true, snapshot: null }), true);
    assert.equal(locationReady({ enabled: true, required: false, snapshot: null }), true);
    assert.equal(locationReady({ enabled: true, required: true, snapshot: null }), false);
    assert.equal(locationReady({ enabled: true, required: true, snapshot }), true);
    assert.equal(locationSourceLabel('CURRENT_LOCATION'), '当前位置');
  });
});
