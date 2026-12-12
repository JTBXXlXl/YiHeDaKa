import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../src/config/environment';
import { SigninTokenService } from '../src/modules/checkin/signin-token.service';

const config = (secret: string) =>
  ({ get: () => secret }) as unknown as ConfigService<EnvironmentVariables, true>;

describe('M4-BE-06 signed rotating QR token', () => {
  const tokenService = new SigninTokenService(config('s'.repeat(48)));
  const sessionId = randomUUID();
  const activityId = randomUUID();
  const now = new Date('2026-11-16T10:00:05.000Z');

  it('reuses one signed jti within a 45-second round and rotates at boundary', () => {
    const until = new Date(now.getTime() + 120000);
    const first = tokenService.issue(sessionId, activityId, until, now);
    const same = tokenService.issue(sessionId, activityId, until, new Date(now.getTime() + 1000));
    expect(same.token).toBe(first.token);
    const next = tokenService.issue(
      sessionId,
      activityId,
      until,
      new Date(first.expiresAt.getTime()),
    );
    expect(next.token).not.toBe(first.token);
    expect(tokenService.verify(first.token, now)).toMatchObject({
      sid: sessionId,
      aid: activityId,
    });
    expect(() => tokenService.verify(first.token, first.expiresAt)).toThrow();
  });

  it('rejects tampering, future use, expiration and missing secret', () => {
    const issued = tokenService.issue(sessionId, activityId, new Date(now.getTime() + 30000), now);
    const last = issued.token.slice(-1) === 'A' ? 'B' : 'A';
    expect(() => tokenService.verify(issued.token.slice(0, -1) + last, now)).toThrow();
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const lastIndex = alphabet.indexOf(issued.token.at(-1)!);
    const equivalent = alphabet[(lastIndex & 48) | ((lastIndex + 1) & 15)];
    expect(() => tokenService.verify(issued.token.slice(0, -1) + equivalent, now)).toThrow();
    expect(() => tokenService.verify(issued.token, new Date(now.getTime() - 60000))).toThrow();
    expect(() => tokenService.verify(issued.token, issued.expiresAt)).toThrow();
    expect(() =>
      new SigninTokenService(config('')).issue(sessionId, activityId, now, now),
    ).toThrow();
  });
});
