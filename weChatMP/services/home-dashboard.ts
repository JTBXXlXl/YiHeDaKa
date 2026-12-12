import { activityService, type Activity } from './activities';
import {
  statisticsService,
  type CalendarDayStatus,
  type MonthCalendar,
} from './statistics';
import { AppError } from './http';

export interface HomeStatCard {
  key: string;
  label: string;
  value: string;
  unit: string;
  tone: string;
}

export interface HomeTodayItem {
  id: string;
  title: string;
  type: Activity['type'];
  status: 'pending' | 'done';
  statusLabel: string;
  meta: string;
  actionLabel: string;
}

export interface HomeDashboard {
  todayKey: string;
  /** 最长连续打卡天数 */
  maxStreak: number;
  stats: HomeStatCard[];
  pendingToday: HomeTodayItem[];
  doneToday: HomeTodayItem[];
  ongoing: Activity[];
  empty: boolean;
}

export function localDateKey(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function classifyTodayActivity(
  status: CalendarDayStatus,
  activity: Activity,
): 'pending' | 'done' | 'skip' {
  if (activity.type !== 'CHECKIN' || activity.status !== 'PUBLISHED') return 'skip';
  if (status === 'COMPLETED') return 'done';
  if (status === 'INCOMPLETE') return 'pending';
  return 'skip';
}

export function findDayStatus(calendar: MonthCalendar, todayKey: string): CalendarDayStatus {
  return calendar.days.find((day) => day.date === todayKey)?.status || 'NO_REQUIREMENT';
}

export function buildHomeStatCards(input: { maxStreak: number }): HomeStatCard[] {
  return [
    {
      key: 'streak',
      label: '最长连续',
      value: String(input.maxStreak),
      unit: '天',
      tone: 'streak',
    },
  ];
}

export function toTodayItem(activity: Activity, status: 'pending' | 'done'): HomeTodayItem {
  const isSignin = activity.type === 'SIGNIN';
  return {
    id: activity.id,
    title: activity.title,
    type: activity.type,
    status,
    statusLabel: status === 'done' ? '已完成' : '待完成',
    meta: `${isSignin ? '签到' : '打卡'} · ${activity.timezone || 'Asia/Shanghai'}`,
    actionLabel: status === 'done' ? '查看' : isSignin ? '去签到' : '去打卡',
  };
}

export function mapHomeError(error: unknown): string {
  if (!(error instanceof AppError)) return '首页加载失败，请重试';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  if (error.code === 'SESSION_INVALID') return '登录状态已失效，请重新登录';
  return error.message || '首页加载失败，请重试';
}

const MAX_TODAY_ACTIVITY_LOOKUPS = 20;

/** Compose dashboard from approved month calendar + published activities. No dedicated global stats API. */
export async function loadHomeDashboard(now = new Date()): Promise<HomeDashboard> {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const todayKey = localDateKey(now);

  const [monthAll, activityPage] = await Promise.all([
    statisticsService.monthCalendar(year, month),
    activityService.list(1, 'PUBLISHED'),
  ]);

  const ongoing = (activityPage.items || []).filter((item) => item.status === 'PUBLISHED');
  const checkins = ongoing.filter((item) => item.type === 'CHECKIN').slice(0, MAX_TODAY_ACTIVITY_LOOKUPS);

  const classified = await Promise.all(
    checkins.map(async (activity) => {
      try {
        const calendar = await statisticsService.monthCalendar(year, month, activity.id);
        const status = findDayStatus(calendar, todayKey);
        return { activity, kind: classifyTodayActivity(status, activity) };
      } catch {
        return { activity, kind: 'skip' as const };
      }
    }),
  );

  const pendingToday: HomeTodayItem[] = [];
  const doneToday: HomeTodayItem[] = [];
  classified.forEach((row) => {
    if (row.kind === 'pending') pendingToday.push(toTodayItem(row.activity, 'pending'));
    if (row.kind === 'done') doneToday.push(toTodayItem(row.activity, 'done'));
  });

  const maxStreak = monthAll.summary.maxStreak || 0;
  return {
    todayKey,
    maxStreak,
    stats: buildHomeStatCards({ maxStreak }),
    pendingToday,
    doneToday,
    ongoing,
    empty: ongoing.length === 0 && pendingToday.length === 0 && doneToday.length === 0,
  };
}
