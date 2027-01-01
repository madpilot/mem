import { describe, expect, it } from 'vitest';
import { categoryDrop, categoryPosition, dropDepths, removingSubtree } from './category-moves.js';
import { outline } from './lists.js';
import { buildCategory } from './test/fixtures.js';

// Work > Reports, Home > Garden.
const work = buildCategory({ name: 'Work', position: 'a0' });
const reports = buildCategory({ name: 'Reports', parentId: work.id, position: 'a0' });
const home = buildCategory({ name: 'Home', position: 'a1' });
const garden = buildCategory({ name: 'Garden', parentId: home.id, position: 'a0' });
const categories = [work, reports, home, garden];
const rows = outline(categories);
const names = (shown: typeof rows) => shown.map(({ category }) => category.name);

describe('removingSubtree', () => {
  it('takes out the category and everything beneath it', () => {
    expect(names(removingSubtree(work.id, rows))).toEqual(['Home', 'Garden']);
  });
});

describe('dropDepths', () => {
  it('lets a category nest under the row above, or close off to the row below', () => {
    // Between Reports (1) and Home (0).
    expect(dropDepths(2, rows)).toEqual({ lowest: 0, highest: 2 });
  });

  it('keeps the top of the outline at the top level', () => {
    expect(dropDepths(0, rows)).toEqual({ lowest: 0, highest: 0 });
  });
});

describe('categoryDrop', () => {
  it('goes after the sibling at the same depth', () => {
    expect(categoryDrop(2, 0, rows)).toEqual({ parentId: null, afterId: work.id });
  });

  it('goes first under the row above when it nests deeper', () => {
    expect(categoryDrop(3, 1, rows)).toEqual({ parentId: home.id, afterId: null });
  });

  it('goes first at the top', () => {
    expect(categoryDrop(0, 0, rows)).toEqual({ parentId: null, afterId: null });
  });
});

describe('categoryPosition', () => {
  it('puts the category between its new siblings', () => {
    const moved = buildCategory({ position: 'a5' });
    const position = categoryPosition(moved.id, { parentId: null, afterId: work.id }, [
      ...categories,
      moved,
    ]);

    expect(position > work.position && position < home.position).toBe(true);
  });

  it('puts the category first under its new parent', () => {
    const position = categoryPosition(work.id, { parentId: home.id, afterId: null }, categories);

    expect(position < garden.position).toBe(true);
  });
});
