import { describe, expect, it } from 'vitest';
import { dayHeader, dayOf, describeDate, relativeDay } from './dates.js';

const MELBOURNE = 'Australia/Melbourne';
const LOCALE = 'en-AU';
// A Friday.
const TODAY = '2027-01-01';

describe('dayOf', () => {
  it('takes a floating date as it is, wherever you are', () => {
    expect(dayOf({ kind: 'floatingDate', date: '2027-01-02' }, MELBOURNE)).toBe('2027-01-02');
  });

  it('puts an instant on the day it falls in the time zone', () => {
    // 11pm UTC on the 1st is 10am on the 2nd in Melbourne.
    const date = { kind: 'instant', instant: '2027-01-01T23:00:00Z' } as const;

    expect(dayOf(date, MELBOURNE)).toBe('2027-01-02');
    expect(dayOf(date, 'UTC')).toBe('2027-01-01');
  });
});

describe('relativeDay', () => {
  it('names the days either side of today', () => {
    expect(relativeDay('2026-12-31', TODAY, LOCALE)).toBe('Yesterday');
    expect(relativeDay(TODAY, TODAY, LOCALE)).toBe('Today');
    expect(relativeDay('2027-01-02', TODAY, LOCALE)).toBe('Tomorrow');
  });

  it('gives a weekday within the week ahead', () => {
    expect(relativeDay('2027-01-05', TODAY, LOCALE)).toBe('Tuesday');
  });

  it('gives a short date further out', () => {
    expect(relativeDay('2027-01-20', TODAY, LOCALE)).toBe('20 Jan');
  });
});

describe('dayHeader', () => {
  it('names today and tomorrow between the date and the weekday', () => {
    expect(dayHeader(TODAY, TODAY, LOCALE)).toBe('1 Jan · Today · Friday');
    expect(dayHeader('2027-01-02', TODAY, LOCALE)).toBe('2 Jan · Tomorrow · Saturday');
    expect(dayHeader('2027-01-04', TODAY, LOCALE)).toBe('4 Jan · Monday');
  });
});

describe('describeDate', () => {
  it('adds the time to a date that has one', () => {
    const date = { kind: 'floatingDateTime', date: '2027-01-02', time: '14:30' } as const;

    expect(describeDate(date, TODAY, MELBOURNE, LOCALE)).toBe('Tomorrow 2:30 pm');
  });
});
