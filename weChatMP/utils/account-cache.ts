/** Private cache identity is published only by authStore. No auth/http imports here. */
export interface AccountCacheScope {
  readonly userId: string;
  readonly sessionVersion: number;
  readonly generation: number;
}
type CacheKind = 'checkin-draft' | 'checkin-record' | 'checkin-last-target' | 'my-circles';
const PREFIX = 'easyhe_account_cache_v1:';
const LEGACY = ['easyhe_checkin_draft_', 'easyhe_checkin_record_', 'easyhe_checkin_last_target_'];
const touched = new Set<string>();
const cleaners = new Set<() => void>();
let current: AccountCacheScope | null = null;
let generation = 0;

export function captureAccountCacheScope(): AccountCacheScope | null { return current; }
export function isCurrentAccountCacheScope(scope: AccountCacheScope | null): scope is AccountCacheScope {
  return scope !== null && scope === current;
}
export function onAccountCacheReset(cleaner: () => void): () => void {
  cleaners.add(cleaner);
  return () => cleaners.delete(cleaner);
}

/** Cold restore may retain only the restored owner's namespaced data. */
export function resetAccountCaches(preserveUserId?: string | null): void {
  current = null;
  generation++;
  for (const cleaner of cleaners) {
    try { cleaner(); } catch { /* Continue invalidating other caches. */ }
  }
  const keys = new Set(touched);
  try { for (const key of wx.getStorageInfoSync().keys) keys.add(key); } catch { /* Older/failing SDK: use tracked keys. */ }
  const preserved = preserveUserId ? `${PREFIX}${encodeURIComponent(preserveUserId)}:` : '';
  for (const key of keys) {
    const legacy = LEGACY.some((prefix) => key.startsWith(prefix));
    if (!legacy && (!key.startsWith(PREFIX) || preserved && key.startsWith(preserved))) continue;
    try { wx.removeStorageSync(key); touched.delete(key); } catch { /* Physical cleanup is best effort; namespaces still isolate readers. */ }
  }
}

export function activateAccountCaches(userId: string | null, sessionVersion: number): void {
  if (!userId) { current = null; return; }
  if (current?.userId === userId && current.sessionVersion === sessionVersion) return;
  current = Object.freeze({ userId, sessionVersion, generation });
}

function key(kind: CacheKind, id: string, scope: AccountCacheScope): string {
  return `${PREFIX}${encodeURIComponent(scope.userId)}:${kind}:${encodeURIComponent(id)}`;
}
export function readAccountCache<T>(kind: CacheKind, id: string, scope: AccountCacheScope | null): T | null {
  if (!id || !isCurrentAccountCacheScope(scope)) return null;
  const name = key(kind, id, scope);
  touched.add(name);
  try {
    const saved: unknown = wx.getStorageSync(name);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    const entry = saved as { ownerId?: unknown; value?: unknown };
    if (entry.ownerId !== scope.userId || entry.value === undefined) return null;
    const value = JSON.parse(JSON.stringify(entry.value)) as T;
    return isCurrentAccountCacheScope(scope) ? value : null;
  } catch { return null; }
}
export function writeAccountCache<T>(kind: CacheKind, id: string, value: T, scope: AccountCacheScope | null): boolean {
  if (!id || !isCurrentAccountCacheScope(scope)) return false;
  const name = key(kind, id, scope);
  touched.add(name);
  try {
    const snapshot = JSON.parse(JSON.stringify(value)) as T;
    if (!isCurrentAccountCacheScope(scope)) return false;
    wx.setStorageSync(name, { ownerId: scope.userId, value: snapshot });
    return true;
  } catch { return false; }
}
export function removeAccountCache(kind: CacheKind, id: string, scope: AccountCacheScope | null): boolean {
  if (!id || !isCurrentAccountCacheScope(scope)) return false;
  const name = key(kind, id, scope);
  try { wx.removeStorageSync(name); touched.delete(name); return true; } catch { return false; }
}
