export function newIdempotencyKey(prefix = 'group-create'): Promise<string> {
  return new Promise((resolve, reject) => wx.getRandomValues({
    length: 16,
    success: ({ randomValues }) => {
      const bytes = new Uint8Array(randomValues);
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      resolve(`${prefix}-${hex}`);
    },
    fail: reject,
  }));
}
