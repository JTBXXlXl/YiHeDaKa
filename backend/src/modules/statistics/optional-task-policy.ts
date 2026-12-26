// User decision on 2026-12-16: tasks are voluntary. Keep earlier business-day history.
export const OPTIONAL_TASKS_FROM = '2026-12-16';

export function tasksAreOptional(day: string): boolean {
  return day >= OPTIONAL_TASKS_FROM;
}
