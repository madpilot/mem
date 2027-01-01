import type { Schemas } from '@mem/client-ts';

type TaskDate = Schemas['TaskDate'];

const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` for `instant` as a clock in `timeZone` shows it. */
export const localDateOf = (instant: Date, timeZone: string): string =>
  // en-CA writes dates as YYYY-MM-DD.
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);

/** The day a do date or deadline falls on in `timeZone`. Floating dates fall on their own date. */
export const dayOf = (date: TaskDate, timeZone: string): string => {
  switch (date.kind) {
    case 'floatingDate':
    case 'floatingDateTime':
      return date.date;
    case 'instant':
      return localDateOf(new Date(date.instant), timeZone);
  }
};

/** `day` at noon UTC, which names the same calendar date in every time zone. */
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);

export const daysBetween = (from: string, to: string): number =>
  Math.round((noon(to).getTime() - noon(from).getTime()) / DAY_MS);

const format = (day: string, locale: string | undefined, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(noon(day));

/** "Today", "Tomorrow", a weekday within the week ahead, or a short date, as the apps say it. */
export const relativeDay = (day: string, today: string, locale?: string): string => {
  const offset = daysBetween(today, day);
  if (offset === -1) {
    return 'Yesterday';
  }
  if (offset === 0) {
    return 'Today';
  }
  if (offset === 1) {
    return 'Tomorrow';
  }
  if (offset >= 2 && offset <= 6) {
    return format(day, locale, { weekday: 'long' });
  }
  return format(day, locale, { day: 'numeric', month: 'short' });
};

/** A section header: "1 Jan · Today · Friday". */
export const dayHeader = (day: string, today: string, locale?: string): string => {
  const parts = [format(day, locale, { day: 'numeric', month: 'short' })];
  const offset = daysBetween(today, day);
  if (offset === 0) {
    parts.push('Today');
  }
  if (offset === 1) {
    parts.push('Tomorrow');
  }
  parts.push(format(day, locale, { weekday: 'long' }));
  return parts.join(' · ');
};

/** A do date or deadline relative to today, with its time if it has one. */
export const describeDate = (
  date: TaskDate,
  today: string,
  timeZone: string,
  locale?: string,
): string => {
  const day = relativeDay(dayOf(date, timeZone), today, locale);
  switch (date.kind) {
    case 'floatingDate':
      return day;
    case 'floatingDateTime':
      return `${day} ${new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(`${date.date}T${date.time}:00Z`))}`;
    case 'instant':
      return `${day} ${new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(date.instant))}`;
  }
};

/** An instant as a date and time where the browser is, such as "1 Jan 2027, 9:00 am". */
export const describeInstant = (instant: string, timeZone: string, locale?: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(
    new Date(instant),
  );
