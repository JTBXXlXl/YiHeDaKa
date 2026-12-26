import { authStore } from '../stores/auth';

interface PageState {
  active: boolean;
  disposed: boolean;
  epoch: number;
  channels: Map<string, number>;
}
export interface PageRequest {
  current(): boolean;
}
const pages = new WeakMap<object, PageState>();
function state(page: object): PageState {
  let value = pages.get(page);
  if (!value) {
    value = { active: true, disposed: false, epoch: 0, channels: new Map() };
    pages.set(page, value);
  }
  return value;
}
export function pageRequestsActive(page: object): boolean {
  const value = state(page);
  return value.active && !value.disposed;
}
export function beginPageRequest(
  page: object,
  channel: string,
  parameters: () => unknown,
): PageRequest {
  const value = state(page);
  const epoch = value.epoch;
  const version = authStore.getSessionVersion();
  const snapshot = JSON.stringify(parameters());
  const sequence = (value.channels.get(channel) || 0) + 1;
  value.channels.set(channel, sequence);
  return {
    current: () =>
      value.active &&
      !value.disposed &&
      value.epoch === epoch &&
      authStore.isCurrentSession(version) &&
      value.channels.get(channel) === sequence &&
      JSON.stringify(parameters()) === snapshot,
  };
}
export function invalidatePageRequests(page: object, channels: string[]): void {
  const value = state(page);
  for (const channel of channels)
    value.channels.set(channel, (value.channels.get(channel) || 0) + 1);
}
export function pausePageRequests(page: object): void {
  const value = state(page);
  value.active = false;
  value.epoch++;
}
export function resumePageRequests(page: object): void {
  const value = state(page);
  if (!value.disposed) value.active = true;
}
export function disposePageRequests(page: object): void {
  const value = state(page);
  value.active = false;
  value.disposed = true;
  value.epoch++;
}
