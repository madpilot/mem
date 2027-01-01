import { daysBetween } from './dates.js';

/** The shortcuts offered when picking a date, as the apps offer them. */
export enum QuickDate {
  Today = 'today',
  Tomorrow = 'tomorrow',
  /** The coming Monday, or the one after if today is Monday. */
  NextWeek = 'nextWeek',
  /** The same day next month, or its last day when next month is shorter. */
  NextMonth = 'nextMonth',
}

const parts = (day: string): Array<number> => day.split('-').map(Number);

const format = (year: number, month: number, date: number): string =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;

/** Days in a month, where `month` counts from 1. */
const daysIn = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

export const addDays = (day: string, days: number): string => {
  const [year = 0, month = 1, date = 1] = parts(day);
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return format(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
};

/** 0 for Sunday to 6 for Saturday. */
export const weekdayOf = (day: string): number => {
  const [year = 0, month = 1, date = 1] = parts(day);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
};

export const quickDay = (quick: QuickDate, today: string): string => {
  switch (quick) {
    case QuickDate.Today:
      return today;
    case QuickDate.Tomorrow:
      return addDays(today, 1);
    case QuickDate.NextWeek: {
      const untilMonday = (8 - weekdayOf(today)) % 7;
      return addDays(today, untilMonday === 0 ? 7 : untilMonday);
    }
    case QuickDate.NextMonth: {
      const [year = 0, month = 1, date = 1] = parts(today);
      const nextYear = month === 12 ? year + 1 : year;
      const nextMonth = month === 12 ? 1 : month + 1;
      return format(nextYear, nextMonth, Math.min(date, daysIn(nextYear, nextMonth)));
    }
  }
};

type WeekInfo = {
  firstDay: number;
};

/** Older engines expose `weekInfo` as a getter; newer ones as `getWeekInfo()`, and some neither. */
type LocaleWithWeekInfo = Intl.Locale & {
  getWeekInfo?: () => WeekInfo;
  weekInfo?: WeekInfo;
};

const weekInfoOf = (locale: LocaleWithWeekInfo): WeekInfo | undefined =>
  locale.getWeekInfo?.() ?? locale.weekInfo;

/** The weekday a week starts on where the browser is: 0 for Sunday, 1 for Monday. */
export const firstWeekday = (locale: string | undefined): number => {
  const info = weekInfoOf(
    new Intl.Locale(locale ?? new Intl.DateTimeFormat().resolvedOptions().locale),
  );
  if (info === undefined) {
    return 1;
  }
  // Intl counts 1 to 7 from Monday, so Sunday is 7.
  return info.firstDay % 7;
};

/**
 * A month as weeks for a calendar, each day `YYYY-MM-DD`, with `null` before the first and after
 * the last so each week has seven cells.
 */
export const monthGrid = (
  year: number,
  month: number,
  firstDay: number,
): Array<Array<string | null>> => {
  const first = format(year, month, 1);
  const lead = (weekdayOf(first) - firstDay + 7) % 7;
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let date = 1; date <= daysIn(year, month); date += 1) {
    cells.push(format(year, month, date));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  const weeks: Array<Array<string | null>> = [];
  for (let start = 0; start < cells.length; start += 7) {
    weeks.push(cells.slice(start, start + 7));
  }
  return weeks;
};

/** Whether `day` is before `today`, for greying out past days. */
export const isPast = (day: string, today: string): boolean => daysBetween(today, day) < 0;

/** The first day of the week `day` is in, for a week starting on `firstDay` (0 for Sunday). */
export const weekStart = (day: string, firstDay: number): string =>
  addDays(day, -((weekdayOf(day) - firstDay + 7) % 7));
