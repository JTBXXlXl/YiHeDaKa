import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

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

/** Create-path snapshot; coords are always present. Scrubbed DB rows may have null lat/lon. */
export interface LocationSnapshot {
  latitude: number;
  longitude: number;
  name: string | null;
  address: string | null;
  source: LocationSource;
  accuracyMeters: number | null;
  capturedAt: Date;
}

export interface LocationPresentation {
  latitude: number | null;
  longitude: number | null;
  name: string | null;
  address: string | null;
  source: LocationSource;
  accuracyMeters: number | null;
  capturedAt: Date;
}

const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '位置快照无效', HttpStatus.BAD_REQUEST);

/** The returned value is an immutable submission-time snapshot, never a map-search reference. */
export function normalizeLocation(
  input: LocationSnapshotInput,
  now = new Date(),
): LocationSnapshot {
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
  )
    throw invalid();
  const capturedAt = new Date(input.capturedAt);
  if (!Number.isFinite(capturedAt.getTime()) || capturedAt.getTime() > now.getTime() + 300_000)
    throw invalid();
  return {
    latitude: input.latitude,
    longitude: input.longitude,
    name: input.name?.trim() || null,
    address: input.address?.trim() || null,
    source: input.source,
    accuracyMeters: input.accuracyMeters ?? null,
    capturedAt,
  };
}

export function presentLocation(
  snapshot: LocationSnapshot | LocationPresentation,
  viewer: { isOwner: boolean; isActivityOwner: boolean; canViewSubmission: boolean },
) {
  if (!viewer.canViewSubmission)
    throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
  const base = {
    name: snapshot.name,
    source: snapshot.source,
    capturedAt: snapshot.capturedAt.toISOString(),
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
