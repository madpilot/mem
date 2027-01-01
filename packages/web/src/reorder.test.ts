import { describe, expect, it } from 'vitest';
import { gapAt, positionFor, taskDrop } from './reorder.js';
import { buildTask } from './test/fixtures.js';

const CATEGORY = 'category';
const inCategory = (position: string, priority = 3) =>
  buildTask({ categoryId: CATEGORY, position, priority });

describe('taskDrop', () => {
  const a = inCategory('a0');
  const b = inCategory('a1');
  const urgent = inCategory('a0', 1);
  const moved = inCategory('a2');

  it('names both neighbours when they order with the moved task', () => {
    expect(taskDrop(moved, 1, [a, b])).toEqual({ afterId: a.id, beforeId: b.id });
  });

  it('names only the neighbour in the same group', () => {
    expect(taskDrop(moved, 1, [urgent, a])).toEqual({ afterId: undefined, beforeId: a.id });
  });

  it('refuses a gap between tasks of other groups', () => {
    const other = inCategory('a5', 2);

    expect(taskDrop(moved, 1, [urgent, other])).toBeUndefined();
  });

  it('orders sub-tasks among their parent’s sub-tasks, whatever their priority', () => {
    const parent = inCategory('a0');
    const first = buildTask({ parentTaskId: parent.id, priority: 1 });
    const child = buildTask({ parentTaskId: parent.id, priority: 4 });

    expect(taskDrop(child, 2, [parent, first])).toEqual({ afterId: first.id, beforeId: undefined });
  });
});

describe('positionFor', () => {
  const a = inCategory('a0');
  const b = inCategory('a1');
  const c = inCategory('a2');

  it('puts the task between its new neighbours', () => {
    const position = positionFor(c, { afterId: a.id, beforeId: b.id }, [a, b, c]) ?? '';

    expect(position > a.position && position < b.position).toBe(true);
  });

  it('puts the task first', () => {
    const position = positionFor(c, { afterId: undefined, beforeId: a.id }, [a, b, c]) ?? '';

    expect(position < a.position).toBe(true);
  });

  it('gives nothing when neither neighbour is there any more', () => {
    expect(positionFor(c, { afterId: 'gone', beforeId: undefined }, [a, c])).toBeUndefined();
  });
});

describe('gapAt', () => {
  it('counts the rows whose middle is above the pointer', () => {
    expect(gapAt([10, 30, 50], 5)).toBe(0);
    expect(gapAt([10, 30, 50], 35)).toBe(2);
    expect(gapAt([10, 30, 50], 60)).toBe(3);
  });
});
