import { captureAccountCacheScope, onAccountCacheReset, type AccountCacheScope } from './account-cache';

export interface AccountPage {
  readonly scope: AccountCacheScope | null;
  current(): boolean;
  dispose(): void;
}

/** A page cannot adopt a new account while still holding the previous one's form. */
export function bindAccountPage(
  page: { setData(data: Record<string, unknown>, callback?: () => void): void },
  scrub: Record<string, unknown>,
): AccountPage {
  const scope = captureAccountCacheScope();
  let active = true;
  const setData = page.setData.bind(page);
  page.setData = (data, callback) => {
    if (active && scope === captureAccountCacheScope()) setData(data, callback);
  };
  const unsubscribe = onAccountCacheReset(() => { active = false; setData(scrub); });
  return {
    scope,
    current: () => active && scope === captureAccountCacheScope(),
    dispose: () => { active = false; unsubscribe(); },
  };
}

export function accountPageCurrent(page: AccountPage | null, scope: AccountCacheScope | null): boolean {
  return (!page || page.current()) && scope === captureAccountCacheScope();
}
