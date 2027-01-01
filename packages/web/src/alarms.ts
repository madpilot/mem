import type { Alarm, NewAlarm, Place, Task } from './api.js';
import { describeDate, localDateOf } from './dates.js';
import { addDays } from './schedule.js';

/** Whether a reminder will go off, and if not, why. */
export enum AlarmState {
  Active = 'active',
  TaskDone = 'taskDone',
  NoDoDate = 'noDoDate',
  NoDeadline = 'noDeadline',
}

/** Minutes before a date that the sheet offers, as the apps offer them. */
export const REMINDER_OFFSETS: ReadonlyArray<number> = [0, -10, -30, -60, -24 * 60];

const MINUTE_MS = 60 * 1000;
const DAY_MINUTES = 24 * 60;

export const alarmState = (alarm: Alarm, task: Task): AlarmState => {
  if (task.completedAt !== null) {
    return AlarmState.TaskDone;
  }
  if (alarm.kind === 'relative') {
    if (alarm.anchor === 'do' && task.doDate === null) {
      return AlarmState.NoDoDate;
    }
    if (alarm.anchor === 'deadline' && task.deadline === null) {
      return AlarmState.NoDeadline;
    }
  }
  return AlarmState.Active;
};

const INACTIVE_REASON: Record<AlarmState, string | undefined> = {
  [AlarmState.Active]: undefined,
  [AlarmState.TaskDone]: 'Off while the task is done',
  [AlarmState.NoDoDate]: 'Off until the task has a do date',
  [AlarmState.NoDeadline]: 'Off until the task has a deadline',
};

/** Why a reminder won't go off, or undefined when it will. */
export const inactiveReason = (state: AlarmState): string | undefined => INACTIVE_REASON[state];

/** Minutes as the apps write them: "1 day", "2 hours", "10 min". */
export const duration = (minutes: number): string => {
  if (minutes % DAY_MINUTES === 0) {
    const days = minutes / DAY_MINUTES;
    return days === 1 ? '1 day' : `${String(days)} days`;
  }
  if (minutes % 60 === 0) {
    return minutes === 60 ? '1 hour' : `${String(minutes / 60)} hours`;
  }
  return `${String(minutes)} min`;
};

export type Describing = {
  places: Array<Place>;
  today: string;
  timeZone: string;
  locale: string | undefined;
};

/** What sets a reminder off, such as "30 min before the do date" or "Leaving Home". */
export const describeTrigger = (trigger: NewAlarm, describing: Describing): string => {
  switch (trigger.kind) {
    case 'absolute':
      return describeDate(trigger.at, describing.today, describing.timeZone, describing.locale);
    case 'relative': {
      const target = trigger.anchor === 'do' ? 'do date' : 'deadline';
      if (trigger.offsetMinutes === 0) {
        return `At the ${target}`;
      }
      const direction = trigger.offsetMinutes < 0 ? 'before' : 'after';
      return `${duration(Math.abs(trigger.offsetMinutes))} ${direction} the ${target}`;
    }
    case 'location': {
      const place = describing.places.find((candidate) => candidate.id === trigger.placeId);
      if (place === undefined) {
        return trigger.trigger === 'arrive' ? 'Arriving at a place' : 'Leaving a place';
      }
      return trigger.trigger === 'arrive' ? `Arriving at ${place.name}` : `Leaving ${place.name}`;
    }
  }
};

export type ReminderSuggestion = {
  title: string;
  at: Extract<NewAlarm, { kind: 'absolute' }>['at'];
};

const wallClock = (instant: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);

/**
 * Times a reminder is often wanted at: in five minutes, this evening while it's still more than
 * an hour off, tomorrow morning, and this time next week. The evening and morning are wall-clock
 * times, so they stay at 6 pm and 9 am wherever the owner is when they go off.
 */
export const reminderSuggestions = (now: Date, timeZone: string): Array<ReminderSuggestion> => {
  const today = localDateOf(now, timeZone);
  const suggestions: Array<ReminderSuggestion> = [
    {
      title: 'In 5 minutes',
      at: { kind: 'instant', instant: new Date(now.getTime() + 5 * MINUTE_MS).toISOString() },
    },
  ];
  const inAnHour = new Date(now.getTime() + 60 * MINUTE_MS);
  if (localDateOf(inAnHour, timeZone) === today && wallClock(inAnHour, timeZone) < '18:00') {
    suggestions.push({
      title: 'Later',
      at: { kind: 'floatingDateTime', date: today, time: '18:00' },
    });
  }
  suggestions.push(
    {
      title: 'Tomorrow',
      at: { kind: 'floatingDateTime', date: addDays(today, 1), time: '09:00' },
    },
    {
      title: 'Next week',
      at: {
        kind: 'instant',
        instant: new Date(now.getTime() + 7 * DAY_MINUTES * MINUTE_MS).toISOString(),
      },
    },
  );
  return suggestions;
};

/** A `datetime-local` input's value, `YYYY-MM-DDTHH:mm`, as a wall-clock alarm time. */
export const floatingTimeOf = (value: string): ReminderSuggestion['at'] | undefined => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { kind: 'floatingDateTime', date: match[1], time: match[2] };
};

/** A new alarm that goes off as `alarm` does, for a copy of its task. */
export const copyOfAlarm = (alarm: Alarm): NewAlarm => {
  switch (alarm.kind) {
    case 'absolute':
      return { kind: 'absolute', at: alarm.at, isPriority: alarm.isPriority };
    case 'relative':
      return {
        kind: 'relative',
        anchor: alarm.anchor,
        offsetMinutes: alarm.offsetMinutes,
        isPriority: alarm.isPriority,
      };
    case 'location':
      return {
        kind: 'location',
        placeId: alarm.placeId,
        trigger: alarm.trigger,
        isPriority: alarm.isPriority,
      };
  }
};

/** A distance as the apps' radius label shows it: "150 m", "1.5 km". */
export const distance = (metres: number, locale: string | undefined): string =>
  metres < 1000
    ? new Intl.NumberFormat(locale, { style: 'unit', unit: 'meter' }).format(metres)
    : new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: 'kilometer',
        maximumFractionDigits: 1,
      }).format(metres / 1000);
