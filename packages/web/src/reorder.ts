import { generateKeyBetween } from 'fractional-indexing';
import type { Task } from './api.js';

/** The gap a dragged task was dropped in, named by its neighbours in the same group. */
export type TaskDrop = {
  /** The task straight above the gap, when it's in the group. */
  afterId: string | undefined;
  /** The task straight below the gap, when it's in the group. */
  beforeId: string | undefined;
};

/**
 * Whether `task` orders among the same tasks as `other`. Sub-tasks order among their parent's
 * other sub-tasks, whatever their priority; others among their category's tasks of the same
 * priority, as the server sorts by priority before position.
 */
export const isSibling = (task: Task, other: Task): boolean => {
  if (task.parentTaskId !== other.parentTaskId) {
    return false;
  }
  return (
    task.parentTaskId !== null ||
    (task.categoryId === other.categoryId && task.priority === other.priority)
  );
};

/**
 * Where `moved` lands in gap `gap` of `shown`, the list as shown without it; gap 0 is above the
 * first task. Undefined when neither neighbour is in its group, so the drop is refused rather than
 * moving the task somewhere other than where it was dropped.
 */
export const taskDrop = (moved: Task, gap: number, shown: Array<Task>): TaskDrop | undefined => {
  const above = gap > 0 ? shown[gap - 1] : undefined;
  const below = shown[gap];
  const drop = {
    afterId: above !== undefined && isSibling(above, moved) ? above.id : undefined,
    beforeId: below !== undefined && isSibling(below, moved) ? below.id : undefined,
  };
  return drop.afterId === undefined && drop.beforeId === undefined ? undefined : drop;
};

// Fractional indexes sort by character code, as Postgres's "C" collation does, not by locale.
const byPosition = (a: Task, b: Task): number => {
  if (a.position === b.position) {
    return a.id < b.id ? -1 : 1;
  }
  return a.position < b.position ? -1 : 1;
};

/**
 * The position that puts `moved` in the gap `drop` names, among its open siblings in `tasks`.
 * Undefined when neither neighbour is among them any more.
 */
export const positionFor = (
  moved: Task,
  drop: TaskDrop,
  tasks: Array<Task>,
): string | undefined => {
  const peers = tasks
    .filter((task) => task.id !== moved.id && isSibling(task, moved) && task.completedAt === null)
    .sort(byPosition);
  const after = peers.findIndex((task) => task.id === drop.afterId);
  const before = peers.findIndex((task) => task.id === drop.beforeId);
  let slot: number;
  if (after !== -1) {
    slot = after + 1;
  } else if (before !== -1) {
    slot = before;
  } else {
    return undefined;
  }
  return generateKeyBetween(peers[slot - 1]?.position ?? null, peers[slot]?.position ?? null);
};

/** The gap a pointer at `y` is over, given each shown row's vertical middle, top to bottom. */
export const gapAt = (middles: Array<number>, y: number): number =>
  middles.filter((middle) => middle < y).length;
