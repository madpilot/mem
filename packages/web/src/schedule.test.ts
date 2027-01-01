import { describe, expect, it } from 'vitest';
import { QuickDate, addDays, firstWeekday, monthGrid, quickDay, weekStart } from './schedule.js';

describe('quickDay', () => {
  // A Friday.
  const FRIDAY = '2027-01-01';

  it('gives today and tomorrow', () => {
    expect(quickDay(QuickDate.Today, FRIDAY)).toBe(FRIDAY);
    expect(quickDay(QuickDate.Tomorrow, FRIDAY)).toBe('2027-01-02');
  });

  it('gives the coming Monday for next week', () => {
    expect(quickDay(QuickDate.NextWeek, FRIDAY)).toBe('2027-01-04');
  });

  it('skips to the Monday after when today is Monday', () => {
    expect(quickDay(QuickDate.NextWeek, '2027-01-04')).toBe('2027-01-11');
  });

  it('gives the same day next month, or its last day', () => {
    expect(quickDay(QuickDate.NextMonth, FRIDAY)).toBe('2027-02-01');
    expect(quickDay(QuickDate.NextMonth, '2027-01-31')).toBe('2027-02-28');
    expect(quickDay(QuickDate.NextMonth, '2027-12-15')).toBe('2028-01-15');
  });
});

describe('addDays', () => {
  it('crosses months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('monthGrid', () => {
  it('pads the first week to start on the chosen weekday', () => {
    const weeks = monthGrid(2027, 1, 1);

    expect(weeks[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(weeks.at(-1)).toEqual([
      '2027-01-25',
      '2027-01-26',
      '2027-01-27',
      '2027-01-28',
      '2027-01-29',
      '2027-01-30',
      '2027-01-31',
    ]);
  });

  it('starts on Sunday when the locale does', () => {
    expect(monthGrid(2027, 1, 0)[0]?.[5]).toBe('2027-01-01');
  });
});

describe('firstWeekday', () => {
  it('starts Australian weeks on Monday and American ones on Sunday', () => {
    expect(firstWeekday('en-AU')).toBe(1);
    expect(firstWeekday('en-US')).toBe(0);
  });
});

describe('weekStart', () => {
  it('goes back to the Monday for a week starting Monday', () => {
    expect(weekStart('2027-01-01', 1)).toBe('2026-12-28');
  });

  it('goes back to the Sunday for a week starting Sunday', () => {
    expect(weekStart('2027-01-01', 0)).toBe('2026-12-27');
  });

  it('keeps a day that starts its week', () => {
    expect(weekStart('2026-12-28', 1)).toBe('2026-12-28');
  });
});
