const DEADLOCK = '40P01';
const SERIALIZATION = '40001';

function isRetryableTxError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidates = [
    (error as { code?: string }).code,
    (error as { meta?: { code?: string } }).meta?.code,
    extractPostgresCode(error),
  ].filter(Boolean) as string[];
  return candidates.some((code) => code === DEADLOCK || code === SERIALIZATION);
}

function extractPostgresCode(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/\b(40P01|40001)\b/);
  return match?.[1];
}

/** Postgres deadlock / serialization failure → 短暂退避后重试。 */
export async function withDeadlockRetry<T>(
  run: () => Promise<T>,
  attempts = 5,
  baseDelayMs = 40,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (!isRetryableTxError(error) || attempt === attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
    }
  }
  throw lastError;
}
