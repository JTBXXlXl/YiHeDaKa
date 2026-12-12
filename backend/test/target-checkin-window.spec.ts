import { businessDateAt, targetLastDate } from '../src/modules/activity/target-checkin-window';

describe('target checkin business-day window', () => {
  it('counts thirty local calendar days including the start day', () => {
    const start = new Date('2026-11-27T23:30:00+08:00');
    expect(targetLastDate(start, 'Asia/Shanghai', 30)).toBe('2026-12-26');
    expect(businessDateAt(new Date('2026-12-26T23:59:00+08:00'), 'Asia/Shanghai')).toBe(
      '2026-12-26',
    );
    expect(businessDateAt(new Date('2026-12-27T00:00:00+08:00'), 'Asia/Shanghai')).toBe(
      '2026-12-27',
    );
  });
});
