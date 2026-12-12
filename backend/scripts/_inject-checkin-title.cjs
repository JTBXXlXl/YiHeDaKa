/** Shared snippet logic mirrored into backend integrate scripts' api(). */
module.exports = function withCheckinTitle(path, method, body) {
  let payload = body;
  if (
    method === 'POST' &&
    path === '/checkins' &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    !payload.omitTitle &&
    !Object.prototype.hasOwnProperty.call(payload, 'title')
  ) {
    payload = { title: '联调打卡', ...payload };
  }
  if (payload && typeof payload === 'object' && 'omitTitle' in payload) {
    const { omitTitle: _omit, ...rest } = payload;
    payload = rest;
  }
  return payload;
};
