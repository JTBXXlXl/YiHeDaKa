import { isFullJestDatabase } from './helpers/isolated-test-target';

describe('full Jest database isolation', () => {
  const keys = [
    'EASYHE_FULL_ISOLATED',
    'EASYHE_FULL_DATABASE',
    'EASYHE_FULL_DATABASE_PORT',
  ] as const;
  const previous = keys.map((key) => process.env[key]);
  beforeEach(() => {
    process.env.EASYHE_FULL_ISOLATED = '1';
    process.env.EASYHE_FULL_DATABASE = 'easyhe_prelaunch_123456789abc';
    process.env.EASYHE_FULL_DATABASE_PORT = '59123';
  });
  afterAll(() =>
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }),
  );
  it('accepts only the exact runner-owned loopback database and port', () => {
    expect(
      isFullJestDatabase(
        new URL('postgresql://postgres@127.0.0.1:59123/easyhe_prelaunch_123456789abc'),
      ),
    ).toBe(true);
  });
  it.each([
    'postgresql://postgres@remote:59123/easyhe_prelaunch_123456789abc',
    'postgresql://postgres@127.0.0.1:5432/easyhe_prelaunch_123456789abc',
    'postgresql://postgres@127.0.0.1:59123/easyhe',
    'postgresql://postgres@127.0.0.1:59123/easyhe_prelaunch_abcdef123456',
  ])('rejects unrelated target %s', (target) => {
    expect(isFullJestDatabase(new URL(target))).toBe(false);
  });
  it('rejects the matching address without explicit full-run opt-in', () => {
    delete process.env.EASYHE_FULL_ISOLATED;
    expect(
      isFullJestDatabase(
        new URL('postgresql://postgres@127.0.0.1:59123/easyhe_prelaunch_123456789abc'),
      ),
    ).toBe(false);
  });
});
