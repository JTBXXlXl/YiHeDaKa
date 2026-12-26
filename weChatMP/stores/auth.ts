import { createStore } from './create-store';
import { storage } from '../utils/storage';
import { clearMediaCache } from '../utils/media-cache';
import { activateAccountCaches, resetAccountCaches } from '../utils/account-cache';

export interface CurrentUser {
  themeId?: string;
  id: string;
  status: 'ACTIVE' | 'DISABLED' | 'DELETED';
  nickname?: string;
  avatarUrl?: string;
  bio?: string;
  maskedPhone?: string;
}

interface AuthState {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  user: Nullable<CurrentUser>;
  isAuthenticated: boolean;
}

const store = createStore<AuthState>({
  accessToken: '',
  refreshToken: '',
  accessExpiresAt: '',
  refreshExpiresAt: '',
  user: null,
  isAuthenticated: false,
});

// A login/logout boundary invalidates in-flight work, even when the same user logs in again.
// Token rotation within that boundary must not invalidate concurrent business requests.
let sessionVersion = 0;

function credentialsChanged(patch: Partial<AuthState>): boolean {
  const current = store.getState();
  return (patch.accessToken !== undefined && patch.accessToken !== current.accessToken) ||
    (patch.refreshToken !== undefined && patch.refreshToken !== current.refreshToken) ||
    (patch.user !== undefined && patch.user?.id !== current.user?.id);
}

function privateOwner(state: Partial<AuthState>): string | null {
  return state.isAuthenticated && state.user?.status === 'ACTIVE' ? state.user.id : null;
}
function clearPrivateState(preserveUserId?: string | null): void {
  resetAccountCaches(preserveUserId);
  clearMediaCache();
}

function persistSession(accessToken: string, refreshToken: string, user: CurrentUser, accessExpiresAt: string, refreshExpiresAt: string): void {
  storage.setAccessToken(accessToken);
  storage.setRefreshToken(refreshToken);
  storage.setUser(user);
  storage.setExpiresAt(accessExpiresAt, refreshExpiresAt);
  activateAccountCaches(user.status === 'ACTIVE' ? user.id : null, sessionVersion);
  store.setState({ accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, user, isAuthenticated: true });
}

export const authStore = {
  ...store,

  getSessionVersion(): number { return sessionVersion; },
  isCurrentSession(version: number): boolean { return version === sessionVersion; },

  setState(patch: Partial<AuthState>): void {
    const current = store.getState();
    const next = { ...current, ...patch };
    if (credentialsChanged(patch)) {
      sessionVersion++;
      clearPrivateState();
    } else if (privateOwner(current) !== privateOwner(next)) clearPrivateState();
    activateAccountCaches(privateOwner(next), sessionVersion);
    store.setState(patch);
  },

  restore(): void {
    const firstRestore = sessionVersion === 0 && !store.getState().isAuthenticated;
    const accessToken = storage.getAccessToken();
    const refreshToken = storage.getRefreshToken();
    const user = storage.getUser<CurrentUser>();
    const accessExpiresAt = storage.getAccessExpiresAt();
    const refreshExpiresAt = storage.getRefreshExpiresAt();
    const next = { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, user, isAuthenticated: Boolean(accessToken || refreshToken) };
    const changed = credentialsChanged({ accessToken, refreshToken, user });
    if (changed) sessionVersion++;
    if (changed || firstRestore || privateOwner(store.getState()) !== privateOwner(next)) {
      clearPrivateState(firstRestore ? privateOwner(next) : null);
    }
    activateAccountCaches(privateOwner(next), sessionVersion);
    store.setState({
      accessToken,
      refreshToken,
      accessExpiresAt,
      refreshExpiresAt,
      user,
      isAuthenticated: Boolean(accessToken || refreshToken),
    });
  },

  setSession(accessToken: string, refreshToken: string, user: CurrentUser, accessExpiresAt = '', refreshExpiresAt = ''): void {
    sessionVersion++;
    clearPrivateState();
    persistSession(accessToken, refreshToken, user, accessExpiresAt, refreshExpiresAt);
  },

  rotateSession(version: number, accessToken: string, refreshToken: string, user: CurrentUser, accessExpiresAt = '', refreshExpiresAt = ''): boolean {
    if (version !== sessionVersion || store.getState().user?.id !== user.id) return false;
    if (privateOwner(store.getState()) !== (user.status === 'ACTIVE' ? user.id : null)) clearPrivateState();
    persistSession(accessToken, refreshToken, user, accessExpiresAt, refreshExpiresAt);
    return true;
  },

  updateUser(version: number, user: CurrentUser, options?: { persist?: boolean }): boolean {
    if (version !== sessionVersion || store.getState().user?.id !== user.id) return false;
    if (privateOwner(store.getState()) !== (user.status === 'ACTIVE' ? user.id : null)) clearPrivateState();
    if (options?.persist !== false) storage.setUser(user);
    activateAccountCaches(user.status === 'ACTIVE' ? user.id : null, sessionVersion);
    store.setState({ user });
    return true;
  },

  clearSession(): void {
    sessionVersion++;
    clearPrivateState();
    storage.clearSession();
    store.setState({ accessToken: '', refreshToken: '', accessExpiresAt: '', refreshExpiresAt: '', user: null, isAuthenticated: false });
  },
};

