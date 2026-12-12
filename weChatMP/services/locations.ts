export type LocationSource = 'CHOOSE_LOCATION' | 'CURRENT_LOCATION';

export interface LocationSnapshotInput {
  latitude: number;
  longitude: number;
  name?: string | null;
  address?: string | null;
  source: LocationSource;
  accuracyMeters?: number | null;
  capturedAt: string;
}

export interface LocationSnapshot {
  latitude: number;
  longitude: number;
  name: string | null;
  address: string | null;
  source: LocationSource;
  accuracyMeters: number | null;
  capturedAt: string;
}

/** Desensitized view for ordinary members — no coords/address/accuracy keys. */
export interface LocationPublicView {
  name: string | null;
  source: LocationSource;
  capturedAt: string;
}

export interface LocationPreciseView extends LocationPublicView {
  address: string | null;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
}

export class LocationValidationError extends Error {
  constructor(message = '位置快照无效') {
    super(message);
    this.name = 'LocationValidationError';
  }
}

/** Round to NUMERIC(10,7) contract used by M3-BE-05. */
export function roundCoordinate(value: number): number {
  return Math.round(value * 10_000_000) / 10_000_000;
}

export function normalizeLocation(input: LocationSnapshotInput, now = new Date()): LocationSnapshot {
  if (
    !Number.isFinite(input.latitude) ||
    !Number.isFinite(input.longitude) ||
    input.latitude < -90 ||
    input.latitude > 90 ||
    input.longitude < -180 ||
    input.longitude > 180 ||
    Math.abs(input.latitude * 10_000_000 - Math.round(input.latitude * 10_000_000)) > 0.000001 ||
    Math.abs(input.longitude * 10_000_000 - Math.round(input.longitude * 10_000_000)) > 0.000001 ||
    !['CHOOSE_LOCATION', 'CURRENT_LOCATION'].includes(input.source) ||
    (input.accuracyMeters !== undefined &&
      input.accuracyMeters !== null &&
      (!Number.isFinite(input.accuracyMeters) || input.accuracyMeters < 0)) ||
    (input.name !== undefined && input.name !== null && input.name.length > 200) ||
    (input.address !== undefined && input.address !== null && input.address.length > 500) ||
    !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.capturedAt)
  ) {
    throw new LocationValidationError();
  }
  const capturedAt = new Date(input.capturedAt);
  if (!Number.isFinite(capturedAt.getTime()) || capturedAt.getTime() > now.getTime() + 300_000) {
    throw new LocationValidationError();
  }
  return {
    latitude: input.latitude,
    longitude: input.longitude,
    name: input.name?.trim() || null,
    address: input.address?.trim() || null,
    source: input.source,
    accuracyMeters: input.accuracyMeters ?? null,
    capturedAt: capturedAt.toISOString(),
  };
}

export function presentLocation(
  snapshot: LocationSnapshot,
  viewer: { isOwner: boolean; isActivityOwner: boolean; canViewSubmission: boolean },
): LocationPublicView | LocationPreciseView {
  if (!viewer.canViewSubmission) throw new LocationValidationError('资源不存在');
  const base: LocationPublicView = {
    name: snapshot.name,
    source: snapshot.source,
    capturedAt: snapshot.capturedAt,
  };
  if (!viewer.isOwner && !viewer.isActivityOwner) return base;
  return {
    ...base,
    address: snapshot.address,
    latitude: snapshot.latitude,
    longitude: snapshot.longitude,
    accuracyMeters: snapshot.accuracyMeters,
  };
}

export function locationReady(input: {
  enabled: boolean;
  required: boolean;
  snapshot: LocationSnapshot | null;
}): boolean {
  if (!input.enabled) return true;
  if (input.snapshot) return true;
  // optional: skip or reject both allow other content to submit
  if (!input.required) return true;
  return false;
}

export function locationSourceLabel(source: LocationSource): string {
  return source === 'CHOOSE_LOCATION' ? '地图选点' : '当前位置';
}

export function hasPreciseCoordinates(
  view: LocationPublicView | LocationPreciseView,
): view is LocationPreciseView {
  return 'latitude' in view && typeof (view as LocationPreciseView).latitude === 'number';
}

/** Privacy copy shown before any WeChat location API is invoked. */
export const LOCATION_PRIVACY_COPY =
  '位置仅用于本次打卡凭证。默认仅你和活动发起人可看精确坐标；普通成员互看时只显示地点名称。拒绝授权时，不要求位置的活动仍可继续提交。保留与删除口径待 M3-PM-02 / M4 正式冻结。';
