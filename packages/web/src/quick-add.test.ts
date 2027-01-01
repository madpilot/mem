import { parse } from '@mem/parser';
import { describe, expect, it } from 'vitest';
import type { AddPreset } from './quick-add.js';
import { newTaskFrom } from './quick-add.js';

const WORK = { id: 'c0ffee00-0000-4000-8000-000000000001', name: 'Work' };
const NOW = new Date('2027-01-01T01:00:00Z');
const TODAY = { kind: 'floatingDate', date: '2027-01-01' } as const;

const draft = (text: string) =>
  parse({ text, now: NOW, tz: 'Australia/Melbourne', categories: [WORK] });

describe('newTaskFrom', () => {
  describe('from a list with presets', () => {
    const preset: AddPreset = { categoryId: 'list-category', doDate: TODAY };

    it('takes the list’s category and day when the text names neither', () => {
      expect(newTaskFrom(draft('Buy milk'), preset)).toEqual({
        title: 'Buy milk',
        priority: 3,
        categoryId: 'list-category',
        doDate: TODAY,
      });
    });

    it('takes the category and day the text names instead', () => {
      expect(newTaskFrom(draft('Send the report #Work tomorrow !!1'), preset)).toEqual({
        title: 'Send the report',
        priority: 1,
        categoryId: WORK.id,
        doDate: { kind: 'floatingDate', date: '2027-01-02' },
      });
    });
  });

  describe('with chip choices', () => {
    it('lets a chip beat the text', () => {
      expect(
        newTaskFrom(
          draft('Send the report #Work tomorrow'),
          {},
          {
            categoryId: { value: undefined },
            doDate: { value: null },
            priority: 2,
          },
        ),
      ).toEqual({ title: 'Send the report', priority: 2 });
    });

    it('adds a description', () => {
      expect(newTaskFrom(draft('Call Sam'), {}, { notes: ' About the car ' })).toEqual({
        title: 'Call Sam',
        priority: 3,
        notes: 'About the car',
      });
    });
  });

  describe('under a parent', () => {
    it('makes a sub-task of it', () => {
      expect(newTaskFrom(draft('Book a venue'), { parentTaskId: 'parent' })).toEqual({
        title: 'Book a venue',
        priority: 3,
        parentTaskId: 'parent',
      });
    });
  });

  describe('from the Inbox', () => {
    it('leaves the category out, so the server files it in the Inbox', () => {
      expect(newTaskFrom(draft('Buy milk'), {})).toEqual({ title: 'Buy milk', priority: 3 });
    });

    it('carries a deadline the text names', () => {
      expect(newTaskFrom(draft('Tax return due 3 Jan'), {}).deadline).toEqual({
        kind: 'floatingDate',
        date: '2027-01-03',
      });
    });
  });
});
