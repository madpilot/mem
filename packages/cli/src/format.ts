import type { Schemas } from '@mem/client-ts';

type TaskDate = Schemas['TaskDate'];
type Task = Schemas['Task'];

const pad = (value: number): string => String(value).padStart(2, '0');

/** An instant as `YYYY-MM-DD HH:mm` on the wall clock in `tz`. */
export const formatInstant = (instant: string, tz: string): string => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  return `${String(part('year'))}-${pad(part('month'))}-${pad(part('day'))} ${pad(part('hour'))}:${pad(part('minute'))}`;
};

export const formatDate = (date: TaskDate, tz: string): string => {
  switch (date.kind) {
    case 'floatingDate':
      return date.date;
    case 'floatingDateTime':
      return `${date.date} ${date.time}`;
    case 'instant':
      return formatInstant(date.instant, tz);
  }
};

/** Extra facts shown after a task's title. */
export type TaskNotes = {
  categoryName: string | undefined;
  overdue: boolean;
};

/** One line per task: short ID, priority, title, then dates and category. */
export const formatTask = (task: Task, tz: string, notes: TaskNotes): string => {
  const details: Array<string> = [];
  if (task.doDate !== null) {
    details.push(`do ${formatDate(task.doDate, tz)}`);
  }
  if (task.deadline !== null) {
    details.push(`due ${formatDate(task.deadline, tz)}`);
  }
  if (notes.categoryName !== undefined) {
    details.push(`#${notes.categoryName}`);
  }
  if (task.completedAt !== null) {
    details.push('done');
  }
  if (notes.overdue) {
    details.push('overdue');
  }
  const suffix = details.length === 0 ? '' : `  · ${details.join(' · ')}`;
  return `${task.shortId}  !!${String(task.priority)}  ${task.title}${suffix}`;
};
