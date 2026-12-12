import { createStore } from './create-store';
import { storage } from '../utils/storage';
import { clearMediaCache } from '../utils/media-cache';

export interface CurrentUser {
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

export const authStore = {
  ...store,

  restore(): void {
    const accessToken = storage.getAccessToken();
    const refreshToken = storage.getRefreshToken();
    const user = storage.getUser<CurrentUser>();
    const accessExpiresAt = storage.getAccessExpiresAt();
    const refreshExpiresAt = storage.getRefreshExpiresAt();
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
    if (store.getState().user?.id !== user.id) clearMediaCache();
    storage.setAccessToken(accessToken);
    storage.setRefreshToken(refreshToken);
    storage.setUser(user);
    storage.setExpiresAt(accessExpiresAt, refreshExpiresAt);
    store.setState({ accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, user, isAuthenticated: true });
  },

  clearSession(): void {
    clearMediaCache();
    storage.clearSession();
    store.setState({ accessToken: '', refreshToken: '', accessExpiresAt: '', refreshExpiresAt: '', user: null, isAuthenticated: false });
  },
};

