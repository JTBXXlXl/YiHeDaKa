import {
  personalReminderWindow,
  quietAt,
  reminderWindow,
  taskBusinessDate,
} from '../src/modules/notification/reminder.policy';

describe('M15 reminder time policy', () => {
  it('uses task timezone for due time and business date', () => {
    const at = new Date('2026-11-18T11:30:00Z');
    expect(taskBusinessDate(at, 'Asia/Shanghai')).toBe('2026-11-18');
    expect(reminderWindow(at, 'Asia/Shanghai', '18:00', '20:00').due).toBe(true);
    expect(
      reminderWindow(new Date('2026-11-18T11:29:00Z'), 'Asia/Shanghai', '18:00', '20:00').due,
    ).toBe(false);
  });

  it('triggers at window start when the window is shorter than 30 minutes', () => {
    expect(
      reminderWindow(new Date('2026-11-18T11:50:00Z'), 'Asia/Shanghai', '19:50', '20:00').due,
    ).toBe(true);
  });

  it('applies quiet hours in the user timezone', () => {
    const at = new Date('2026-11-18T14:00:00Z');
    expect(quietAt(at, 'Asia/Shanghai')).toBe(true);
    expect(quietAt(at, 'UTC')).toBe(false);
  });
});

describe('M6 personal reminder time policy', () => {
  it('uses the rule timezone and ISO weekdays with a bounded window', () => {
    const monday = new Date('2026-11-23T12:00:00Z');
    expect(personalReminderWindow(monday, 'Asia/Shanghai', '20:00', [1]).due).toBe(true);
    expect(personalReminderWindow(monday, 'Asia/Shanghai', '20:00', [2]).due).toBe(false);
    expect(
      personalReminderWindow(new Date('2026-11-23T12:05:00Z'), 'Asia/Shanghai', '20:00', []).due,
    ).toBe(false);
    expect(personalReminderWindow(monday, 'Europe/London', '20:00', []).due).toBe(false);
  });
});
