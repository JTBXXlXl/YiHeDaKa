const { it } = require('node:test');
const assert = require('node:assert/strict');
const records = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release', version: '1.2.3' } }),
  getDeviceInfo: () => ({ platform: 'android' }),
  getAppBaseInfo: () => ({ SDKVersion: '3.0.0' }),
  getRealtimeLogManager: () => ({ addFilterMsg() {}, info: (...args) => records.push(args), error: (...args) => records.push(args) }),
};
const { beginRequestDiagnostic, networkFailureKind } = require('../.test-build/utils/request-diagnostics.js');

it('reports production list requests without query contents and correlates outcomes', () => {
  const diagnostic = beginRequestDiagnostic('/groups/discover?q=secret&page=1', 'GET', false);
  diagnostic.finish({ statusCode: 503, errorCode: 503, requestId: 'req-test' }, true);
  assert.equal(records.length, 2);
  const start = records[0][1];
  const failure = records[1][1];
  assert.equal(start.environment, 'production');
  assert.equal(start.version, '1.2.3');
  assert.equal(start.platform, 'android');
  assert.equal(start.authenticated, false);
  assert.equal(start.trace, failure.trace);
  assert.equal(failure.phase, 'failure');
  assert.equal(failure.statusCode, 503);
  assert.equal(failure.requestId, 'req-test');
  assert.ok(failure.durationMs >= 0);
  assert.ok(!JSON.stringify(records).includes('secret'));
  assert.equal(beginRequestDiagnostic('/me/profile', 'GET', true), undefined);
});

it('classifies network errors without returning raw payloads', () => {
  for (const [errMsg, expected] of [
    ['request:fail timeout', 'timeout'],
    ['request:fail url not in domain list https://secret', 'domain_not_allowed'],
    ['request:fail SSL certificate error', 'tls'],
    ['request:fail ERR_NAME_NOT_RESOLVED', 'dns'],
    ['request:fail abort', 'abort'],
    ['request:fail network error', 'connection'],
    ['secret arbitrary payload', 'unknown'],
  ]) assert.equal(networkFailureKind({ errMsg }), expected);
});

it('tolerates missing and throwing realtime SDKs', () => {
  delete wx.getRealtimeLogManager;
  assert.doesNotThrow(() => beginRequestDiagnostic('/groups/discover', 'GET', false).finish({}, true));
  wx.getRealtimeLogManager = () => { throw new Error('unavailable'); };
  assert.doesNotThrow(() => beginRequestDiagnostic('/groups/search', 'GET', false).finish({}, true));
});
