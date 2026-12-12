import {
  normalizeLocation,
  presentLocation,
  type LocationSnapshotInput,
} from '../src/modules/location/location.policy';

const input = {
  latitude: 23.12911,
  longitude: 113.264385,
  name: '旧地点',
  address: '旧地址',
  source: 'CHOOSE_LOCATION' as const,
  capturedAt: '2026-11-16T08:00:00+08:00',
};

describe('M3-BE-05 location contract stub', () => {
  it('keeps a submission-time copy independent of later map changes', () => {
    const original = structuredClone(input);
    const snapshot = normalizeLocation(original, new Date('2026-11-16T01:00:00Z'));
    original.address = '当前搜索结果';
    expect(snapshot.address).toBe('旧地址');
  });

  it('never exposes coordinates or accuracy to another ordinary member', () => {
    const snapshot = normalizeLocation(input, new Date('2026-11-16T01:00:00Z'));
    const ordinary = presentLocation(snapshot, {
      isOwner: false,
      isActivityOwner: false,
      canViewSubmission: true,
    });
    expect(ordinary).toEqual(expect.objectContaining({ name: '旧地点' }));
    expect(ordinary).not.toHaveProperty('latitude');
    expect(ordinary).not.toHaveProperty('longitude');
    expect(ordinary).not.toHaveProperty('accuracyMeters');
    expect(ordinary).not.toHaveProperty('address');
    expect(
      presentLocation(snapshot, { isOwner: true, isActivityOwner: false, canViewSubmission: true }),
    ).toHaveProperty('latitude');
    expect(() =>
      presentLocation(snapshot, {
        isOwner: false,
        isActivityOwner: false,
        canViewSubmission: false,
      }),
    ).toThrow();
  });

  it('rejects invalid coordinates, precision, source, and future capture time', () => {
    const now = new Date('2026-11-16T01:00:00Z');
    for (const change of [
      { latitude: 91 },
      { longitude: -181 },
      { latitude: 23.12345678 },
      { source: 'SEARCH_RESULT' },
      { capturedAt: '2026-11-16T02:00:00Z' },
    ])
      expect(() =>
        normalizeLocation({ ...input, ...change } as LocationSnapshotInput, now),
      ).toThrow();
  });

  it('accepts exact coordinate and capture-time boundaries, then rejects the next increment', () => {
    const now = new Date('2026-11-16T01:00:00Z');
    const edge = normalizeLocation(
      {
        ...input,
        latitude: -90,
        longitude: 180,
        accuracyMeters: 0,
        capturedAt: '2026-11-16T01:05:00Z',
      },
      now,
    );
    expect(edge.latitude).toBe(-90);
    expect(edge.longitude).toBe(180);
    for (const change of [
      { latitude: -90.0000001 },
      { longitude: 180.0000001 },
      { accuracyMeters: -0.0000001 },
      { capturedAt: '2026-11-16T01:05:00.001Z' },
    ])
      expect(() => normalizeLocation({ ...input, ...change }, now)).toThrow();
  });
});
