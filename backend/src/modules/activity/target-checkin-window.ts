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
