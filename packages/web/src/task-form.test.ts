import { beforeEach, describe, expect, it } from 'vitest';
import type { Task } from './api.js';
import { formOf, patchFrom } from './task-form.js';
import type { TaskForm } from './task-form.js';
import { buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';

describe('formOf', () => {
  it('fills the date and time inputs from a floating date and time', () => {
    const task = buildTask({
      doDate: { kind: 'floatingDateTime', date: '2027-01-04', time: '09:30' },
    });

    expect(formOf(task, TZ).doDate).toEqual({ date: '2027-01-04', time: '09:30' });
  });

  it('shows an instant at the wall-clock time where the browser is', () => {
    const task = buildTask({ deadline: { kind: 'instant', instant: '2027-01-03T22:00:00Z' } });

    expect(formOf(task, TZ).deadline).toEqual({ date: '2027-01-04', time: '09:00' });
  });

  it('leaves the inputs empty without a date', () => {
    const task = buildTask({ doDate: null });

    expect(formOf(task, TZ).doDate).toEqual({ date: '', time: '' });
  });
});

describe('patchFrom', () => {
  let task: Task;
  let initial: TaskForm;

  const subject = (edit: Partial<TaskForm>) => patchFrom(initial, { ...initial, ...edit });

  describe('for a task with an instant deadline', () => {
    beforeEach(() => {
      task = buildTask({
        title: 'Pay the rates',
        notes: null,
        priority: 3,
        doDate: { kind: 'floatingDate', date: '2027-01-04' },
        deadline: { kind: 'instant', instant: '2027-01-03T22:00:00Z' },
      });
      initial = formOf(task, TZ);
    });

    it('is undefined when nothing changed', () => {
      expect(subject({})).toBeUndefined();
    });

    it('sends only the fields that changed', () => {
      expect(subject({ title: 'Pay the council rates', priority: 1 })).toEqual({
        title: 'Pay the council rates',
        priority: 1,
      });
    });

    it('trims the title', () => {
      expect(subject({ title: '  Pay the rates  ' })).toBeUndefined();
    });

    it('leaves the instant alone when only the do date changed', () => {
      expect(subject({ doDate: { date: '2027-01-05', time: '' } })).toEqual({
        doDate: { kind: 'floatingDate', date: '2027-01-05' },
      });
    });

    it('writes a picked time as a floating date and time', () => {
      expect(subject({ deadline: { date: '2027-01-04', time: '17:00' } })).toEqual({
        deadline: { kind: 'floatingDateTime', date: '2027-01-04', time: '17:00' },
      });
    });

    it('clears a date whose input was emptied', () => {
      expect(subject({ doDate: { date: '', time: '' } })).toEqual({ doDate: null });
    });

    describe('with notes', () => {
      beforeEach(() => {
        initial = formOf({ ...task, notes: 'Council' }, TZ);
      });

      it('clears notes that were emptied', () => {
        expect(subject({ notes: '' })).toEqual({ notes: null });
      });
    });
  });
});
