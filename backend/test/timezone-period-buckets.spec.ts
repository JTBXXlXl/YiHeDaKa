import { businessDateAt } from '../src/modules/statistics/completion-business-day';
import {
  readingMonthStart,
  readingWeekStart,
} from '../src/modules/statistics/reading-period.policy';

describe('B7-12 timezone offset and week/month buckets', () => {
  it('splits the same UTC instant across Asia/Shanghai and America/New_York business days', () => {
    const nearShanghaiMidnight = new Date('2026-03-07T16:00:00.000Z');
    expect(businessDateAt(nearShanghaiMidnight, 'Asia/Shanghai')).toBe('2026-03-08');
    expect(businessDateAt(nearShanghaiMidnight, 'America/New_York')).toBe('2026-03-07');

    const nearNyMidnight = new Date('2026-03-08T04:59:00.000Z');
    expect(businessDateAt(nearNyMidnight, 'America/New_York')).toBe('2026-03-07');
    expect(businessDateAt(nearNyMidnight, 'Asia/Shanghai')).toBe('2026-03-08');

    const afterNyMidnight = new Date('2026-03-08T05:00:00.000Z');
    expect(businessDateAt(afterNyMidnight, 'America/New_York')).toBe('2026-03-08');
    expect(businessDateAt(afterNyMidnight, 'Asia/Shanghai')).toBe('2026-03-08');
  });

  it('keeps America/New_York business days continuous across 2026 DST transitions', () => {
    // 2026-03-08 spring forward 02:00 → 03:00 local (07:00Z).
    expect(businessDateAt(new Date('2026-03-08T06:59:00.000Z'), 'America/New_York')).toBe(
      '2026-03-08',
    );
    expect(businessDateAt(new Date('2026-03-08T07:00:00.000Z'), 'America/New_York')).toBe(
      '2026-03-08',
    );
    expect(businessDateAt(new Date('2026-03-08T07:30:00.000Z'), 'America/New_York')).toBe(
      '2026-03-08',
    );
    // 2026-11-01 fall back 02:00 → 01:00 local (06:00Z first occurrence).
    expect(businessDateAt(new Date('2026-11-01T05:59:00.000Z'), 'America/New_York')).toBe(
      '2026-11-01',
    );
    expect(businessDateAt(new Date('2026-11-01T06:30:00.000Z'), 'America/New_York')).toBe(
      '2026-11-01',
    );
    expect(businessDateAt(new Date('2026-11-02T04:59:00.000Z'), 'America/New_York')).toBe(
      '2026-11-01',
    );
    expect(businessDateAt(new Date('2026-11-02T05:00:00.000Z'), 'America/New_York')).toBe(
      '2026-11-02',
    );
  });

  it('keeps Asia/Shanghai day boundaries stable (no DST) around US transition instants', () => {
    expect(businessDateAt(new Date('2026-03-08T07:00:00.000Z'), 'Asia/Shanghai')).toBe(
      '2026-03-08',
    );
    expect(businessDateAt(new Date('2026-03-08T15:59:00.000Z'), 'Asia/Shanghai')).toBe(
      '2026-03-08',
    );
    expect(businessDateAt(new Date('2026-03-08T16:00:00.000Z'), 'Asia/Shanghai')).toBe(
      '2026-03-09',
    );
  });

  it('buckets reading weeks on Monday and months on the first UTC calendar day', () => {
    expect(readingWeekStart(new Date('2026-03-08T00:00:00.000Z'))).toBe('2026-03-02'); // Sun
    expect(readingWeekStart(new Date('2026-03-09T00:00:00.000Z'))).toBe('2026-03-09'); // Mon
    expect(readingWeekStart(new Date('2026-03-15T00:00:00.000Z'))).toBe('2026-03-09'); // Sun
    expect(readingMonthStart(new Date('2026-03-31T00:00:00.000Z'))).toBe('2026-03-01');
    expect(readingMonthStart(new Date('2026-04-01T00:00:00.000Z'))).toBe('2026-04-01');
  });
});
