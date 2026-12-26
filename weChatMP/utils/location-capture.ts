import { showToast } from './ui-overlay';
import type { LocationSnapshot } from '../services/locations';
import { AppError } from '../services/http';

/**
 * TEMP 2026-11-19：定位能力暂时关闭。
 * 恢复时请从 git 历史取回 chooseLocation / getLocation / openLocation 完整实现
 * （含 location-auth、normalizeLocation）。
 */

/** User-tap only. Requests auth then wx.chooseLocation. */
export async function captureChooseLocation(): Promise<LocationSnapshot> {
  throw new AppError('定位功能暂未开放', 'LOCATION_UNAVAILABLE');
}

/** User-tap only. Requests auth then wx.getLocation(gcj02). */
export async function captureCurrentLocation(): Promise<LocationSnapshot> {
  throw new AppError('定位功能暂未开放', 'LOCATION_UNAVAILABLE');
}

export function openPreciseLocation(snapshot: {
  latitude: number;
  longitude: number;
  name?: string | null;
  address?: string | null;
}): void {
  showToast({ title: '定位功能暂未开放', icon: 'none' });
  void snapshot;
}
