import type { Task } from './api.js';
import { describe, expect, it } from 'vitest';
import { nest, outline, searchTasks, todaySections, upcomingDays } from './lists.js';
import { buildCategory, buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';
const TODAY = '2027-01-01';
const on = (date: string) => ({ kind: 'floatingDate', date }) as const;

describe('nest', () => {
  it('puts sub-tasks under their parent', () => {
    const parent = buildTask();
    const child = buildTask({ parentTaskId: parent.id });

    expect(nest([parent, child])).toEqual([{ task: parent, subTasks: [child] }]);
  });

  it('lists a sub-task on its own when its parent isn’t listed', () => {
    const child = buildTask({ parentTaskId: 'elsewhere' });

    expect(nest([child])).toEqual([{ task: child, subTasks: [] }]);
  });
});

describe('todaySections', () => {
  const subject = (...tasks: Array<ReturnType<typeof buildTask> & { overdue: boolean }>) =>
    todaySections({ date: TODAY, tasks }, TZ);

  it('leads with tasks whose deadline is today or past', () => {
    const dueToday = { ...buildTask({ deadline: on(TODAY) }), overdue: false };
    const missed = { ...buildTask({ deadline: on('2026-12-30') }), overdue: true };

    expect(subject(dueToday, missed).deadlines).toEqual([dueToday, missed]);
  });

  it('keeps a task late only against its do date in Overdue', () => {
    const late = { ...buildTask({ doDate: on('2026-12-30') }), overdue: true };

    expect(subject(late)).toMatchObject({ deadlines: [], overdue: [late], due: [] });
  });

  it('doesn’t list a late task with a deadline due twice', () => {
    const both = {
      ...buildTask({ doDate: on('2026-12-30'), deadline: on(TODAY) }),
      overdue: true,
    };

    expect(subject(both)).toMatchObject({ deadlines: [both], overdue: [], due: [] });
  });
});

describe('upcomingDays', () => {
  const days = (tasks: Array<Task>, count = 3) =>
    upcomingDays(tasks, TODAY, TZ, count).map(({ day, tasks: listed }) => [day, listed]);

  it('lists every day from today, with the tasks for each', () => {
    const today = buildTask({ doDate: on(TODAY) });
    const soon = buildTask({ doDate: on('2027-01-03') });

    expect(days([soon, today])).toEqual([
      [TODAY, [today]],
      ['2027-01-02', []],
      ['2027-01-03', [soon]],
    ]);
  });

  it('runs on to the last task’s day', () => {
    const later = buildTask({ doDate: on('2027-01-05') });

    expect(days([later]).at(-1)).toEqual(['2027-01-05', [later]]);
  });

  it('leaves out overdue tasks', () => {
    const late = buildTask({ doDate: on('2026-12-30') });

    expect(upcomingDays([late], TODAY, TZ, 3).flatMap(({ tasks }) => tasks)).toEqual([]);
  });

  it('uses the deadline for a task with no do date', () => {
    const task = buildTask({ deadline: on('2027-01-03') });

    expect(days([task]).at(-1)).toEqual(['2027-01-03', [task]]);
  });
});

describe('outline', () => {
  it('orders the tree by position, children under parents', () => {
    const work = buildCategory({ name: 'Work', position: 'a1' });
    const home = buildCategory({ name: 'Home', position: 'a0' });
    const garden = buildCategory({ name: 'Garden', parentId: home.id, position: 'a0' });

    expect(
      outline([work, garden, home]).map((row) => `${row.category.name}:${String(row.depth)}`),
    ).toEqual(['Home:0', 'Garden:1', 'Work:0']);
  });

  it('leaves out the Inbox and archived categories', () => {
    const inbox = buildCategory({ isInbox: true });
    const archived = buildCategory({ archivedAt: '2026-12-01T00:00:00Z' });

    expect(outline([inbox, archived])).toEqual([]);
  });
});

describe('searchTasks', () => {
  const inbox = buildCategory({ name: 'Inbox', isInbox: true, position: 'a5' });
  const work = buildCategory({ name: 'Work', position: 'a0' });
  const home = buildCategory({ name: 'Home', position: 'a1' });
  const categories = [home, work, inbox];

  it('finds the query in titles and notes, whatever the case and accents', () => {
    const cafe = buildTask({ title: 'Book the Café', categoryId: work.id, position: 'a0' });
    const noted = buildTask({
      title: 'Ring Sam',
      notes: 'about the cafe menu',
      categoryId: work.id,
      position: 'a1',
    });
    const other = buildTask({ title: 'Water the plants', categoryId: work.id });

    expect(searchTasks([cafe, noted, other], categories, ' CAFE ')).toEqual([cafe, noted]);
  });

  it('leaves out completed tasks', () => {
    const done = buildTask({ title: 'Pay the rent', completedAt: '2027-01-01T00:00:00Z' });

    expect(searchTasks([done], categories, 'rent')).toEqual([]);
  });

  it('finds nothing for a blank query', () => {
    expect(searchTasks([buildTask({ title: ' ' })], categories, '  ')).toEqual([]);
  });

  it('orders by priority, then the Inbox and the sidebar order, then position', () => {
    const urgentHome = buildTask({ title: 'Plan a', priority: 1, categoryId: home.id });
    const inInbox = buildTask({ title: 'Plan b', categoryId: inbox.id });
    const workSecond = buildTask({ title: 'Plan c', categoryId: work.id, position: 'a2' });
    const workFirst = buildTask({ title: 'Plan d', categoryId: work.id, position: 'a1' });
    const inHome = buildTask({ title: 'Plan e', categoryId: home.id });

    expect(
      searchTasks([inHome, workSecond, inInbox, workFirst, urgentHome], categories, 'plan'),
    ).toEqual([urgentHome, inInbox, workFirst, workSecond, inHome]);
  });
});
