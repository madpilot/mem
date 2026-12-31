import type { components } from './generated/schema.js';

type TaskDate = components['schemas']['TaskDate'];

/** The three columns a do date, deadline or alarm time is stored in. */
export type DateColumns = {
  date: string | null;
  time: string | null;
  instant: string | null;
};

/** Reads the three date columns back into the API's tagged shape. */
export const fromDateColumns = (
  date: string | null,
  time: string | null,
  instant: Date | null,
): TaskDate | null => {
  if (instant !== null) {
    return { kind: 'instant', instant: instant.toISOString() };
  }
  if (date === null) {
    return null;
  }
  if (time === null) {
    return { kind: 'floatingDate', date };
  }
  // Postgres returns `time` as HH:MM:SS. The API carries minutes only.
  return { kind: 'floatingDateTime', date, time: time.slice(0, 5) };
};

export const toDateColumns = (value: TaskDate | null): DateColumns => {
  if (value === null) {
    return { date: null, time: null, instant: null };
  }
  switch (value.kind) {
    case 'floatingDate':
      return { date: value.date, time: null, instant: null };
    case 'floatingDateTime':
      return { date: value.date, time: value.time, instant: null };
    case 'instant':
      return { date: null, time: null, instant: value.instant };
  }
};
