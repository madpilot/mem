import { describe, expect, it } from 'vitest';
import type { Alarm, NewAlarm } from './api.js';
import {
  AlarmState,
  alarmState,
  copyOfAlarm,
  describeTrigger,
  duration,
  floatingTimeOf,
  reminderSuggestions,
} from './alarms.js';
import { alarmBase, buildPlace, buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';

describe('alarmState', () => {
  const relative = (anchor: 'do' | 'deadline'): Alarm => ({
    ...alarmBase(),
    kind: 'relative',
    anchor,
    offsetMinutes: -30,
  });

  it('is off while the task is done', () => {
    const task = buildTask({ completedAt: '2027-01-01T00:00:00Z' });
    expect(alarmState(relative('do'), task)).toBe(AlarmState.TaskDone);
  });

  it('is off until the date it counts from is set', () => {
    const task = buildTask({ doDate: null, deadline: null });
    expect(alarmState(relative('do'), task)).toBe(AlarmState.NoDoDate);
    expect(alarmState(relative('deadline'), task)).toBe(AlarmState.NoDeadline);
  });

  it('is on once the date is set', () => {
    const task = buildTask({ doDate: { kind: 'floatingDate', date: '2027-01-02' } });
    expect(alarmState(relative('do'), task)).toBe(AlarmState.Active);
  });
});

describe('duration', () => {
  it('writes days, hours and minutes as the apps do', () => {
    expect([1440, 2880, 60, 120, 10].map(duration)).toEqual([
      '1 day',
      '2 days',
      '1 hour',
      '2 hours',
      '10 min',
    ]);
  });
});

describe('describeTrigger', () => {
  const home = buildPlace({ name: 'Home' });
  const describing = { places: [home], today: '2027-01-01', timeZone: TZ, locale: 'en-AU' };
  const describe_ = (trigger: NewAlarm) => describeTrigger(trigger, describing);

  it('names the offset from the date it counts from', () => {
    expect(
      describe_({ kind: 'relative', anchor: 'do', offsetMinutes: -30, isPriority: false }),
    ).toBe('30 min before the do date');
    expect(
      describe_({ kind: 'relative', anchor: 'deadline', offsetMinutes: 0, isPriority: false }),
    ).toBe('At the deadline');
  });

  it('names the place', () => {
    expect(
      describe_({ kind: 'location', placeId: home.id, trigger: 'arrive', isPriority: false }),
    ).toBe('Arriving at Home');
    expect(
      describe_({ kind: 'location', placeId: home.id, trigger: 'leave', isPriority: false }),
    ).toBe('Leaving Home');
  });

  it('falls back when the place is gone', () => {
    expect(
      describe_({ kind: 'location', placeId: 'gone', trigger: 'leave', isPriority: false }),
    ).toBe('Leaving a place');
  });

  it('writes an absolute time relative to today', () => {
    expect(
      describe_({
        kind: 'absolute',
        at: { kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' },
        isPriority: false,
      }),
    ).toBe('Tomorrow 9:00 am');
  });
});

describe('reminderSuggestions', () => {
  describe('in the afternoon', () => {
    // 2 pm in Melbourne.
    const now = new Date('2027-01-01T03:00:00Z');

    it('offers soon, this evening, tomorrow morning and next week', () => {
      expect(reminderSuggestions(now, TZ)).toEqual([
        { title: 'In 5 minutes', at: { kind: 'instant', instant: '2027-01-01T03:05:00.000Z' } },
        { title: 'Later', at: { kind: 'floatingDateTime', date: '2027-01-01', time: '18:00' } },
        { title: 'Tomorrow', at: { kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' } },
        { title: 'Next week', at: { kind: 'instant', instant: '2027-01-08T03:00:00.000Z' } },
      ]);
    });
  });

  describe('within an hour of the evening', () => {
    // 5:30 pm in Melbourne.
    const now = new Date('2027-01-01T06:30:00Z');

    it('leaves out Later', () => {
      expect(reminderSuggestions(now, TZ).map(({ title }) => title)).toEqual([
        'In 5 minutes',
        'Tomorrow',
        'Next week',
      ]);
    });
  });
});

describe('floatingTimeOf', () => {
  it('reads a datetime-local value as a wall-clock time', () => {
    expect(floatingTimeOf('2027-01-05T07:45')).toEqual({
      kind: 'floatingDateTime',
      date: '2027-01-05',
      time: '07:45',
    });
  });

  it('refuses an empty value', () => {
    expect(floatingTimeOf('')).toBeUndefined();
  });
});

describe('copyOfAlarm', () => {
  it('keeps what sets the alarm off, and nothing that names the original', () => {
    const alarm: Alarm = {
      ...alarmBase({ isPriority: true }),
      kind: 'location',
      placeId: 'home',
      trigger: 'leave',
    };
    expect(copyOfAlarm(alarm)).toEqual({
      kind: 'location',
      placeId: 'home',
      trigger: 'leave',
      isPriority: true,
    });
  });
});
