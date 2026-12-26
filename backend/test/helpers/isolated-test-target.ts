/** Full-suite opt-in must match the runner's exact disposable DB name and port. */
export function isFullJestDatabase(url: URL): boolean {
  return (
    process.env.EASYHE_FULL_ISOLATED === '1' &&
    url.hostname === '127.0.0.1' &&
    /^easyhe_prelaunch_[a-f0-9]{12}$/.test(process.env.EASYHE_FULL_DATABASE ?? '') &&
    url.pathname === `/${process.env.EASYHE_FULL_DATABASE}` &&
    Number(url.port) > 0 &&
    Number(url.port) <= 65535 &&
    url.port === process.env.EASYHE_FULL_DATABASE_PORT
  );
}
