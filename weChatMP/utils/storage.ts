const STORAGE_KEYS = {
  accessToken: 'easyhe_access_token',
  refreshToken: 'easyhe_refresh_token',
  accessExpiresAt: 'easyhe_access_expires_at',
  refreshExpiresAt: 'easyhe_refresh_expires_at',
  user: 'easyhe_user',
} as const;

export const storage = {
  getAccessToken(): string {
    return wx.getStorageSync<string>(STORAGE_KEYS.accessToken) || '';
  },

  setAccessToken(token: string): void {
    wx.setStorageSync(STORAGE_KEYS.accessToken, token);
  },

  getRefreshToken(): string {
    return wx.getStorageSync<string>(STORAGE_KEYS.refreshToken) || '';
  },

  setRefreshToken(token: string): void {
    wx.setStorageSync(STORAGE_KEYS.refreshToken, token);
  },

  getAccessExpiresAt(): string { return wx.getStorageSync<string>(STORAGE_KEYS.accessExpiresAt) || ''; },
  getRefreshExpiresAt(): string { return wx.getStorageSync<string>(STORAGE_KEYS.refreshExpiresAt) || ''; },
  setExpiresAt(access: string, refresh: string): void {
    wx.setStorageSync(STORAGE_KEYS.accessExpiresAt, access);
    wx.setStorageSync(STORAGE_KEYS.refreshExpiresAt, refresh);
  },

  getUser<T>(): Nullable<T> {
    return wx.getStorageSync<T>(STORAGE_KEYS.user) || null;
  },

  setUser<T>(user: T): void {
    wx.setStorageSync(STORAGE_KEYS.user, user);
  },

  clearSession(): void {
    wx.removeStorageSync(STORAGE_KEYS.accessToken);
    wx.removeStorageSync(STORAGE_KEYS.refreshToken);
    wx.removeStorageSync(STORAGE_KEYS.accessExpiresAt);
    wx.removeStorageSync(STORAGE_KEYS.refreshExpiresAt);
    wx.removeStorageSync(STORAGE_KEYS.user);
  },
};

