import { tasksAreOptional } from '../src/modules/statistics/optional-task-policy';

describe('voluntary task policy effective business date', () => {
  it('preserves earlier business days and removes requirements from the decision day onward', () => {
    expect(tasksAreOptional('2026-12-15')).toBe(false);
    expect(tasksAreOptional('2026-12-16')).toBe(true);
    expect(tasksAreOptional('2027-01-01')).toBe(true);
  });
});
