import { describe, expect, it } from 'vitest';
import { nest, outline, todaySections, upcomingDays } from './lists.js';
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
  it('groups tasks after today by day, soonest first', () => {
    const later = buildTask({ doDate: on('2027-01-05') });
    const soon = buildTask({ doDate: on('2027-01-02') });
    const today = buildTask({ doDate: on(TODAY) });

    expect(upcomingDays([later, soon, today], TODAY, TZ)).toEqual([
      { day: '2027-01-02', tasks: [soon] },
      { day: '2027-01-05', tasks: [later] },
    ]);
  });

  it('uses the deadline for a task with no do date', () => {
    const task = buildTask({ deadline: on('2027-01-03') });

    expect(upcomingDays([task], TODAY, TZ)).toEqual([{ day: '2027-01-03', tasks: [task] }]);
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
