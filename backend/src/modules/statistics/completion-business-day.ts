export function businessDateAt(instant: Date, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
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

export function nextBusinessDate(instant: Date, timezone: string): string {
  const day = businessDateAt(instant, timezone);
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
}

export function dateValue(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Invalid business date');
  const value = new Date(`${day}T00:00:00.000Z`);
  if (value.toISOString().slice(0, 10) !== day) throw new Error('Invalid business date');
  return value;
}
