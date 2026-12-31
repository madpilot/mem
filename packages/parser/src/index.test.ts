import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/parser.json' with { type: 'json' };
import { DateKind, MatchKind, parse } from './index.js';
import type { CategoryName, ParseInput } from './index.js';

const categories: Array<CategoryName> = fixtures.defaults.categories;

const input = (text: string, overrides: Partial<ParseInput> = {}): ParseInput => ({
  text,
  now: new Date(fixtures.defaults.now),
  tz: fixtures.defaults.tz,
  categories,
  ...overrides,
});

describe('parse', () => {
  describe('the shared fixture corpus', () => {
    it.each(fixtures.cases)('handles $name', ({ input: caseInput, expected }) => {
      const draft = parse(input(caseInput.text, 'tz' in caseInput ? { tz: caseInput.tz } : {}));

      expect({
        title: draft.title,
        categoryId: draft.categoryId,
        priority: draft.priority,
        doDate: draft.doDate,
        deadline: draft.deadline,
      }).toEqual(expected);
    });
  });

  describe('when tokens are recognised', () => {
    const subject = () => parse(input('Buy line #fishing !!2 at sat by fri'));

    it('reports each match with its position in the text, in text order', () => {
      expect(subject().matches).toEqual([
        { kind: MatchKind.Category, start: 9, end: 17, text: '#fishing' },
        { kind: MatchKind.Priority, start: 18, end: 21, text: '!!2' },
        { kind: MatchKind.DoDate, start: 22, end: 28, text: 'at sat' },
        { kind: MatchKind.Deadline, start: 29, end: 35, text: 'by fri' },
      ]);
    });
  });

  describe('when a match kind is skipped', () => {
    const subject = (skip: Array<MatchKind>) => parse(input('Buy line #fishing !!2 sat', { skip }));

    it('leaves a skipped category in the title', () => {
      const draft = subject([MatchKind.Category]);

      expect(draft.title).toBe('Buy line #fishing');
      expect(draft.categoryId).toBeNull();
    });

    it('leaves a skipped priority in the title', () => {
      const draft = subject([MatchKind.Priority]);

      expect(draft.title).toBe('Buy line !!2');
      expect(draft.priority).toBe(3);
    });

    it('leaves a skipped do date in the title', () => {
      const draft = subject([MatchKind.DoDate]);

      expect(draft.title).toBe('Buy line sat');
      expect(draft.doDate).toBeNull();
    });

    it('still applies the kinds that are not skipped', () => {
      const draft = subject([MatchKind.DoDate]);

      expect(draft.categoryId).toBe('cat-fishing');
      expect(draft.priority).toBe(2);
    });
  });

  describe('when the text has two do dates', () => {
    const subject = () => parse(input('Call bank sat sun'));

    it('applies the first and leaves the second in the title', () => {
      const draft = subject();

      expect(draft.doDate).toEqual({ kind: DateKind.FloatingDate, date: '2027-01-02' });
      expect(draft.title).toBe('Call bank sun');
    });
  });

  describe('when the time zone is unknown', () => {
    const subject = () => parse(input('Call bank tomorrow', { tz: 'Mars/Olympus_Mons' }));

    it('throws a RangeError', () => {
      expect(subject).toThrow(RangeError);
    });
  });
});
