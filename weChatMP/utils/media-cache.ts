/** App-owned persistent images only; never delete other user files. */
const INDEX_KEY = 'easyhe.media-cache.v1';
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 160;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
interface Entry { key: string; path: string; size: number; touched: number }
let entries: Entry[] | undefined;
let generation = 0;
const pending = new Map<string, Promise<string>>();
let writes: Promise<unknown> = Promise.resolve();

export function mediaCacheGeneration(): number { return generation; }

function serializeWrite(operation: () => Promise<string>): Promise<string> {
  const task = writes.then(operation, operation);
  writes = task.catch(() => undefined);
  return task;
}

function owned(path: string): boolean {
  const prefix = `${wx.env.USER_DATA_PATH}/`;
  return path.startsWith(prefix) && /^easyhe-image-[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif)$/.test(path.slice(prefix.length));
}

function discardTransfer(path: string): void {
  if (owned(path) && path.startsWith(`${wx.env.USER_DATA_PATH}/easyhe-image-transfer-`)) {
    remove({ key: '', path, size: 0, touched: 0 });
  }
}

function index(): Entry[] {
  if (!entries) {
    try {
      const saved: unknown = wx.getStorageSync(INDEX_KEY);
      entries = Array.isArray(saved) ? saved.filter((e: Entry) => e &&
        typeof e.key === 'string' && typeof e.path === 'string' && owned(e.path) &&
        Number.isFinite(e.size) && e.size > 0 && Number.isFinite(e.touched)) : [];
    } catch { entries = []; }
  }
  return entries;
}

function persist(): boolean {
  try { wx.setStorageSync(INDEX_KEY, index()); return true; } catch { return false; }
}

function remove(entry: Entry): void {
  entries = index().filter((e) => e !== entry);
  try { wx.getFileSystemManager().unlink({ filePath: entry.path, fail: () => undefined }); } catch { /* best effort */ }
}

export function clearMediaCache(): void {
  generation++;
  pending.clear();
  for (const entry of [...index()]) remove(entry);
  entries = [];
  persist();
}

/** Caller must validate current access before reading private cached media. */
export function cachedMedia(scope: string, identity: string, download: () => Promise<string>): Promise<string> {
  if (!scope) return download();
  const key = JSON.stringify([scope, identity]);
  const existing = pending.get(key);
  if (existing) return existing;
  const version = generation;
  const task = (async () => {
    for (const entry of [...index()]) if (Date.now() - entry.touched > MAX_AGE) remove(entry);
    const hit = index().find((entry) => entry.key === key);
    if (hit) {
      const exists = await new Promise<boolean>((resolve) => {
        try { wx.getFileSystemManager().access({ path: hit.path, success: () => resolve(true), fail: () => resolve(false) }); }
        catch { resolve(false); }
      });
      if (version !== generation) return '';
      if (exists) { hit.touched = Date.now(); persist(); return hit.path; }
      remove(hit);
      persist();
    }
    const source = await download();
    if (version !== generation) { discardTransfer(source); return ''; }
    if (!source || /^https?:\/\//i.test(source) && !/^https?:\/\/tmp\//i.test(source)) return source;
    return serializeWrite(async () => {
      if (version !== generation) { discardTransfer(source); return ''; }
      try {
        const fs = wx.getFileSystemManager();
        const size = await new Promise<number>((resolve, reject) => fs.getFileInfo({ filePath: source, success: (info) => resolve(info.size), fail: reject }));
        if (version !== generation) { discardTransfer(source); return ''; }
        if (size <= 0 || size > MAX_BYTES) { discardTransfer(source); return owned(source) ? '' : source; }
        let total = index().reduce((sum, entry) => sum + entry.size, 0);
        for (const entry of [...index()].sort((a, b) => a.touched - b.touched)) {
          if (total + size <= MAX_BYTES && index().length < MAX_FILES) break;
          total -= entry.size;
          remove(entry);
        }
        persist();
        const ext = /\.(png|jpe?g|webp|gif)$/i.exec(source)?.[1] || 'jpg';
        const path = `${wx.env.USER_DATA_PATH}/easyhe-image-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
        await new Promise<void>((resolve, reject) => fs.copyFile({ srcPath: source, destPath: path, success: () => resolve(), fail: reject }));
        const entry = { key, path, size, touched: Date.now() };
        if (version !== generation) { remove(entry); discardTransfer(source); return ''; }
        index().push(entry);
        if (!persist()) { remove(entry); discardTransfer(source); return owned(source) ? '' : source; }
        discardTransfer(source);
        return path;
      } catch {
        discardTransfer(source);
        return version === generation && !owned(source) ? source : '';
      }
    });
  })();
  pending.set(key, task);
  void task.finally(() => { if (pending.get(key) === task) pending.delete(key); }).catch(() => undefined);
  return task;
}
