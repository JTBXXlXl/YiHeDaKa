import { env } from '../config/env';

export const REQUEST_DIAGNOSTIC_FILTER = 'easyhe-request-v1';

/** Only fixed list routes are sent: no search keywords, IDs, headers or response bodies. */
export function beginRequestDiagnostic(path: string, method: string, authenticated: boolean) {
  const route = path.split('?')[0];
  if (!['/groups/discover', '/groups/search'].includes(route)) return undefined;
  const startedAt = Date.now();
  const trace = `${startedAt.toString(36)}-${(++sequence).toString(36)}`;
  const base = {
    trace, route, method, authenticated, environment: env.name,
    apiBase: env.apiBaseUrl, timeoutMs: env.requestTimeout,
  };
  const write = (phase: string, fields: Record<string, unknown> = {}) => {
    try {
      if (typeof wx.getRealtimeLogManager !== 'function') return;
      const manager = wx.getRealtimeLogManager();
      // Bound logging volume for this application session, leaving room for failures.
      if (phase !== 'failure' && normalEvents >= 12) return;
      if (phase === 'failure' && failureEvents >= 12) return;
      if (phase === 'failure') failureEvents++; else normalEvents++;
      try { manager.addFilterMsg(REQUEST_DIAGNOSTIC_FILTER); } catch { /* Older SDK. */ }
      let version = '';
      let platform = '';
      let sdk = '';
      try { version = wx.getAccountInfoSync().miniProgram.version; } catch { /* Optional. */ }
      try {
        const device = wx.getDeviceInfo();
        platform = device.platform;
        sdk = wx.getAppBaseInfo().SDKVersion;
      } catch { /* Optional on older SDKs; do not collect device identifiers. */ }
      const record = { ...base, version, platform, sdk, phase,
        at: new Date().toISOString(), durationMs: Math.max(0, Date.now() - startedAt), ...fields };
      if (phase === 'failure') manager.error(REQUEST_DIAGNOSTIC_FILTER, record);
      else manager.info(REQUEST_DIAGNOSTIC_FILTER, record);
    } catch { /* Diagnostics must never affect the request or require our API to be reachable. */ }
  };
  write('start');
  return { finish: (fields: Record<string, unknown>, failed: boolean) => write(failed ? 'failure' : 'success', fields) };
}

let sequence = 0;
let normalEvents = 0;
let failureEvents = 0;

/** Classify SDK text without uploading raw messages (which may contain URLs or secrets). */
export function networkFailureKind(error: unknown): string {
  try {
    const message = String((error as { errMsg?: unknown })?.errMsg || '').toLowerCase();
    if (/timeout|timed out/.test(message)) return 'timeout';
    if (/domain list|合法域名|url not in/.test(message)) return 'domain_not_allowed';
    if (/ssl|tls|certificate|cert_/.test(message)) return 'tls';
    if (/dns|resolve|name_not_resolved/.test(message)) return 'dns';
    if (/abort|cancel/.test(message)) return 'abort';
    if (/connect|network|internet/.test(message)) return 'connection';
  } catch { /* Malformed SDK payload. */ }
  return 'unknown';
}
