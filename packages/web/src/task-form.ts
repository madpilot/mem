import type { Task, TaskDate, TaskPatch } from './api.js';
import { localDateOf } from './dates.js';

/** A do date or deadline as the form's date and time inputs hold it. Empty strings mean unset. */
export type DateFields = {
  /** `YYYY-MM-DD`, or empty for no date. */
  date: string;
  /** `HH:MM`, or empty for a date without a time. */
  time: string;
};

/** A task's editable fields, as the detail form holds them. */
export type TaskForm = {
  title: string;
  notes: string;
  categoryId: string;
  priority: number;
  doDate: DateFields;
  deadline: DateFields;
};

const NO_DATE: DateFields = { date: '', time: '' };

const localTimeOf = (instant: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);

/** An instant shows as the wall-clock time where the browser is, which is what the inputs take. */
export const fieldsOf = (date: TaskDate | null, timeZone: string): DateFields => {
  if (date === null) {
    return NO_DATE;
  }
  switch (date.kind) {
    case 'floatingDate':
      return { date: date.date, time: '' };
    case 'floatingDateTime':
      return { date: date.date, time: date.time };
    case 'instant': {
      const instant = new Date(date.instant);
      return { date: localDateOf(instant, timeZone), time: localTimeOf(instant, timeZone) };
    }
  }
};

/** A date picked in the form. Floating, so it follows the owner across time zones. */
export const dateOf = (fields: DateFields): TaskDate | null => {
  if (fields.date === '') {
    return null;
  }
  if (fields.time === '') {
    return { kind: 'floatingDate', date: fields.date };
  }
  return { kind: 'floatingDateTime', date: fields.date, time: fields.time };
};

export const formOf = (task: Task, timeZone: string): TaskForm => ({
  title: task.title,
  notes: task.notes ?? '',
  categoryId: task.categoryId,
  priority: task.priority,
  doDate: fieldsOf(task.doDate, timeZone),
  deadline: fieldsOf(task.deadline, timeZone),
});

const sameDate = (a: DateFields, b: DateFields): boolean => a.date === b.date && a.time === b.time;

/**
 * Only the fields that changed, so an edit doesn't overwrite what another device changed since the
 * form opened, and an untouched instant isn't rewritten as a floating time. Undefined when nothing
 * changed.
 */
export const patchFrom = (initial: TaskForm, edited: TaskForm): TaskPatch | undefined => {
  const patch: TaskPatch = {};
  const title = edited.title.trim();
  if (title !== initial.title) {
    patch.title = title;
  }
  if (edited.notes !== initial.notes) {
    patch.notes = edited.notes === '' ? null : edited.notes;
  }
  if (edited.categoryId !== initial.categoryId) {
    patch.categoryId = edited.categoryId;
  }
  if (edited.priority !== initial.priority) {
    patch.priority = edited.priority;
  }
  if (!sameDate(edited.doDate, initial.doDate)) {
    patch.doDate = dateOf(edited.doDate);
  }
  if (!sameDate(edited.deadline, initial.deadline)) {
    patch.deadline = dateOf(edited.deadline);
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
};
