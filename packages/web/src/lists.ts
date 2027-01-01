import type { Category, Task, TodayList } from './api.js';
import { dayOf } from './dates.js';
import { addDays } from './schedule.js';

/** A task with its sub-tasks beneath it, when they're in the same list. */
export type TaskTree = {
  task: Task;
  subTasks: Array<Task>;
};

/** Today split as the apps split it: deadlines due, then late do dates, then today. */
export type TodaySections = {
  deadlines: Array<Task>;
  overdue: Array<Task>;
  due: Array<Task>;
};

export type OutlineRow = {
  category: Category;
  depth: number;
};

export type UpcomingDay = {
  day: string;
  tasks: Array<Task>;
};

/** Sub-tasks go under their parent if it's listed too; otherwise they stand on their own. */
export const nest = (tasks: Array<Task>): Array<TaskTree> => {
  const listed = new Set(tasks.map((task) => task.id));
  const children = new Map<string, Array<Task>>();
  for (const task of tasks) {
    if (task.parentTaskId !== null && listed.has(task.parentTaskId)) {
      children.set(task.parentTaskId, [...(children.get(task.parentTaskId) ?? []), task]);
    }
  }
  return tasks
    .filter((task) => task.parentTaskId === null || !listed.has(task.parentTaskId))
    .map((task) => ({ task, subTasks: children.get(task.id) ?? [] }));
};

/**
 * A deadline can't move, so a task whose deadline is today or past leads the list, ahead of tasks
 * that are only late against their do date.
 */
export const todaySections = (list: TodayList, timeZone: string): TodaySections => {
  const deadlineDue = (task: Task) =>
    task.deadline !== null && dayOf(task.deadline, timeZone) <= list.date;
  return {
    deadlines: list.tasks.filter(deadlineDue),
    overdue: list.tasks.filter((task) => task.overdue && !deadlineDue(task)),
    due: list.tasks.filter((task) => !task.overdue && !deadlineDue(task)),
  };
};

export const inboxOf = (categories: Array<Category>): Category | undefined =>
  categories.find((category) => category.isInbox);

export const tasksIn = (tasks: Array<Task>, categoryId: string): Array<Task> =>
  tasks.filter((task) => task.categoryId === categoryId);

/**
 * Every day from today, each with the open tasks for it: by the day of their do date, or of their
 * deadline when they have no do date. Runs `count` days, or on to the last task's day if that's
 * later, so there's always somewhere to add to. Earlier days are overdue, and Today lists those.
 */
export const upcomingDays = (
  tasks: Array<Task>,
  today: string,
  timeZone: string,
  count: number,
): Array<UpcomingDay> => {
  const byDay = new Map<string, Array<Task>>();
  for (const task of tasks) {
    const date = task.doDate ?? task.deadline;
    if (date === null) {
      continue;
    }
    const day = dayOf(date, timeZone);
    if (day >= today) {
      byDay.set(day, [...(byDay.get(day) ?? []), task]);
    }
  }
  const last = [addDays(today, count - 1), ...byDay.keys()].sort().at(-1) ?? today;
  const days: Array<UpcomingDay> = [];
  for (let day = today; day <= last; day = addDays(day, 1)) {
    days.push({ day, tasks: byDay.get(day) ?? [] });
  }
  return days;
};

/** "1 task" or "N tasks", as the apps count them. */
export const taskCount = (count: number): string =>
  count === 1 ? '1 task' : `${String(count)} tasks`;

// Fractional indexes sort by character code, not by locale, so no localeCompare.
const byPosition = (a: Category, b: Category): number => {
  if (a.position < b.position) {
    return -1;
  }
  if (a.position > b.position) {
    return 1;
  }
  return 0;
};

/** The category tree in order, each with its depth. Leaves out the Inbox and archived ones. */
export const outline = (categories: Array<Category>): Array<OutlineRow> => {
  const live = categories.filter((category) => !category.isInbox && category.archivedAt === null);
  const rows: Array<OutlineRow> = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const category of live
      .filter((candidate) => candidate.parentId === parentId)
      .sort(byPosition)) {
      rows.push({ category, depth });
      visit(category.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
};

// Drops accents and case, so "cafe" finds "Café", as the apps' search does.
const folded = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

const byText = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
};

/**
 * The open tasks whose title or notes hold `query`, ignoring case and accents. They come by
 * priority, then in sidebar order of their categories with the Inbox first, then by position, as
 * the apps list search results.
 */
export const searchTasks = (
  tasks: Array<Task>,
  categories: Array<Category>,
  query: string,
): Array<Task> => {
  const wanted = folded(query.trim());
  if (wanted === '') {
    return [];
  }
  const inbox = inboxOf(categories);
  const rank = new Map(outline(categories).map(({ category }, index) => [category.id, index + 1]));
  if (inbox !== undefined) {
    rank.set(inbox.id, 0);
  }
  const rankOf = (task: Task) => rank.get(task.categoryId) ?? Number.MAX_SAFE_INTEGER;
  return tasks
    .filter(
      (task) =>
        task.completedAt === null &&
        (folded(task.title).includes(wanted) || folded(task.notes ?? '').includes(wanted)),
    )
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        rankOf(a) - rankOf(b) ||
        byText(a.position, b.position) ||
        byText(a.id, b.id),
    );
};
