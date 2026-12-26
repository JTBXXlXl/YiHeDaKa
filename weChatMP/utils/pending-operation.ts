import { AppError, assertCurrentSession } from '../services/http';
import { authStore } from '../stores/auth';
import { newIdempotencyKey } from './idempotency';
import { onAccountCacheReset } from './account-cache';

interface PendingOperation {
  fingerprint: string;
  key: Promise<string>;
  uncertain: boolean;
  flight?: Promise<unknown>;
}

// Survives page recreation, but never crosses a login/logout boundary. Do not persist
// comment text, locations or upload credentials in unencrypted device storage.
let version = -1;
const pending = new Map<string, PendingOperation>();
onAccountCacheReset(() => { pending.clear(); version = -1; });

function currentVersion(): number {
  const next = authStore.getSessionVersion();
  if (next !== version) {
    pending.clear();
    version = next;
  }
  return next;
}

export function hasPendingOperation(scope: string): boolean {
  currentVersion();
  return pending.has(scope);
}

export function pendingOperationInput<T>(scope: string): T | undefined {
  currentVersion();
  const entry = pending.get(scope);
  return entry ? JSON.parse(entry.fingerprint) as T : undefined;
}

/** Same intent retries the original key AND body. A changed intent must first resolve
 * the pending result; neither a timeout nor a later conflict proves it was not saved. */
export function runPendingOperation<TInput, TResult>(
  scope: string,
  prefix: string,
  input: TInput,
  execute: (snapshot: TInput, key: string) => Promise<TResult>,
): Promise<TResult> {
  const sessionVersion = currentVersion();
  const fingerprint = JSON.stringify(input);
  let operation = pending.get(scope);
  if (operation && operation.fingerprint !== fingerprint) {
    return Promise.reject(new AppError('上次操作结果未确认，请恢复原内容后重试', 'OPERATION_UNRESOLVED'));
  }
  if (!operation) {
    operation = { fingerprint, key: newIdempotencyKey(prefix), uncertain: false };
    pending.set(scope, operation);
  }
  if (operation.flight) return operation.flight as Promise<TResult>;
  const entry = operation;
  entry.flight = (async () => {
    let sent = false;
    try {
      const key = await entry.key;
      assertCurrentSession(sessionVersion);
      sent = true;
      const result = await execute(JSON.parse(entry.fingerprint) as TInput, key);
      assertCurrentSession(sessionVersion);
      if (pending.get(scope) === entry) pending.delete(scope);
      return result;
    } catch (error) {
      // Only a first, definite rejection can release an intent. Once a result is
      // unknown, keep it even if a retry is rejected after permissions/state change.
      const rejected = error instanceof AppError && [
        'VALIDATION_FAILED', 'CONTENT_REVIEW_REQUIRED', 'CONTENT_REJECTED',
        'FORBIDDEN', 'RESOURCE_NOT_FOUND',
      ].includes(String(error.code));
      if (!sent || (!entry.uncertain && rejected) || !authStore.isCurrentSession(sessionVersion)) {
        if (pending.get(scope) === entry) pending.delete(scope);
      } else {
        entry.uncertain = true;
      }
      throw error;
    } finally {
      entry.flight = undefined;
    }
  })();
  return entry.flight as Promise<TResult>;
}
