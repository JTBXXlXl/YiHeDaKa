export function targetLastDate(startAt: Date, timezone: string, targetDays: number): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(startAt)
      .map((part) => [part.type, part.value]),
  );
  const day = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + targetDays - 1);
  return day.toISOString().slice(0, 10);
}

export function businessDateAt(instant: Date, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Local midnight for a calendar date string (YYYY-MM-DD) in the given IANA timezone. */
function localMidnightUtc(day: string, timezone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const desired = Date.UTC(year, month - 1, date);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  let guess = desired;
  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]),
    );
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const delta = desired - shown;
    if (delta === 0) return new Date(guess);
    guess += delta;
  }
  return new Date(guess);
}

/**
 * Exclusive end instant: local midnight of the calendar day after the last target business day.
 * Satisfies assertTargetWindow (end business date must be strictly after the last target day).
 */
export function endAtFromTargetDays(startAt: Date, timezone: string, targetDays: number): Date {
  const last = targetLastDate(startAt, timezone, targetDays);
  const next = new Date(`${last}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return localMidnightUtc(next.toISOString().slice(0, 10), timezone);
}
