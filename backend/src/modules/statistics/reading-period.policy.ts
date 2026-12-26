import { Prisma } from '@prisma/client';

export type ReadingBucket = {
  completed: Set<string>;
  eligible: Set<string>;
  books: Set<string>;
  audios: Set<string>;
  duration: bigint;
  onTime: Set<string>;
  first: Date | null;
};
export const dateKey = (date: Date) => date.toISOString().slice(0, 10);
/** Month bucket key from the UTC calendar date of the stored DATE (YYYY-MM-01). */
export const readingMonthStart = (date: Date) => `${dateKey(date).slice(0, 7)}-01`;
/** ISO-week Monday (UTC date) for the stored DATE; used by weekly reading projections. */
export const readingWeekStart = (date: Date) => {
  const monday = new Date(`${dateKey(date)}T00:00:00.000Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return dateKey(monday);
};
const monthStart = readingMonthStart;
const weekStart = readingWeekStart;
const bucket = (): ReadingBucket => ({
  completed: new Set(),
  eligible: new Set(),
  books: new Set(),
  audios: new Set(),
  duration: 0n,
  onTime: new Set(),
  first: null,
});
const getBucket = (map: Map<string, ReadingBucket>, key: string) => {
  let value = map.get(key);
  if (!value) {
    value = bucket();
    map.set(key, value);
  }
  return value;
};

/** Shared M10 formula for group and personal projections; scope is the only difference. */
export async function collectUserPeriods(
  tx: Prisma.TransactionClient,
  userId: string,
  groupId?: string,
) {
  const activity = { type: 'CHECKIN' as const, ...(groupId ? { groupId } : {}) };
  const [days, submissions] = await Promise.all([
    tx.userActivityDailyStat.findMany({
      where: { userId, activity },
      select: {
        activityId: true,
        statDate: true,
        required: true,
        completed: true,
        onTime: true,
        firstSubmittedAt: true,
      },
    }),
    tx.checkinSubmission.findMany({
      where: { userId, status: 'VALID', activity },
      select: {
        id: true,
        activityId: true,
        targetDate: true,
        currentVersion: true,
        makeupRecord: { select: { countForLeaderboard: true } },
        versions: {
          select: {
            versionNo: true,
            bookId: true,
            files: {
              select: {
                file: {
                  select: {
                    id: true,
                    category: true,
                    status: true,
                    auditStatus: true,
                    audioDurationMs: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);
  const eligible = new Set(
    submissions
      .filter((s) => !s.makeupRecord || s.makeupRecord.countForLeaderboard)
      .map((s) => `${s.activityId}|${dateKey(s.targetDate)}`),
  );
  const weekly = new Map<string, ReadingBucket>(),
    monthly = new Map<string, ReadingBucket>();
  for (const day of days) {
    if (!day.required || !day.completed) continue;
    const date = dateKey(day.statDate),
      activityDate = `${day.activityId}|${date}`;
    for (const value of [
      getBucket(weekly, weekStart(day.statDate)),
      getBucket(monthly, monthStart(day.statDate)),
    ]) {
      value.completed.add(date);
      if (eligible.has(activityDate)) value.eligible.add(date);
      if (day.onTime) value.onTime.add(date);
      if (day.firstSubmittedAt && (!value.first || day.firstSubmittedAt < value.first))
        value.first = day.firstSubmittedAt;
    }
  }
  for (const submission of submissions) {
    const current = submission.versions.find(
      (version) => version.versionNo === submission.currentVersion,
    );
    // Legacy M4 fixtures/rows may have no readable current version. They still
    // contribute to completion facts, but cannot contribute book/audio metrics.
    if (!current) continue;
    for (const value of [
      getBucket(weekly, weekStart(submission.targetDate)),
      getBucket(monthly, monthStart(submission.targetDate)),
    ]) {
      if (current.bookId) value.books.add(current.bookId);
      for (const { file } of current.files) {
        if (
          file.category !== 'AUDIO' ||
          file.status !== 'BOUND' ||
          file.auditStatus === 'REJECTED' ||
          file.audioDurationMs === null
        )
          continue;
        const audioKey = `${submission.id}|${file.id}`;
        if (value.audios.has(audioKey)) continue;
        value.audios.add(audioKey);
        value.duration += BigInt(file.audioDurationMs);
      }
    }
  }
  return { weekly, monthly };
}
