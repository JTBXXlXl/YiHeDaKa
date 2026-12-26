/** A confirmed business result must never be rejected by a secondary effect. */
export async function runPostSuccess(
  effects: Array<{ label: string; run: () => unknown | Promise<unknown> }>,
  current: () => boolean = () => true,
): Promise<string[]> {
  const warnings: string[] = [];
  for (const effect of effects) {
    if (!current()) break;
    try {
      if (await effect.run() === false) warnings.push(effect.label);
    } catch {
      warnings.push(effect.label);
    }
  }
  return warnings;
}

export function tryAfterSuccess(effect: () => unknown): void {
  try { effect(); } catch { /* The caller has already retained the confirmed result. */ }
}

/** Handles both synchronous SDK errors and asynchronous fail callbacks. */
export function navigateAfterSuccess(
  navigate: (fail: () => void) => void,
  onFailure: () => void,
  current: () => boolean,
): void {
  if (!current()) return;
  let failed = false;
  const fail = () => {
    if (failed || !current()) return;
    failed = true;
    tryAfterSuccess(onFailure);
  };
  try { navigate(fail); } catch { fail(); }
}
