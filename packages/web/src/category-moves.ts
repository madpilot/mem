import { generateKeyBetween } from 'fractional-indexing';
import type { Category } from './api.js';
import type { OutlineRow } from './lists.js';

/** Where a dragged category lands: under which parent, and after which of its siblings. */
export type CategoryDrop = {
  parentId: string | null;
  /** The sibling it goes straight after, or null to go first. */
  afterId: string | null;
};

export type DepthRange = {
  lowest: number;
  highest: number;
};

/** The outline without a category and everything beneath it, so it can't land inside itself. */
export const removingSubtree = (id: string, rows: Array<OutlineRow>): Array<OutlineRow> => {
  let below: number | undefined;
  return rows.filter((row) => {
    if (below !== undefined) {
      if (row.depth > below) {
        return false;
      }
      below = undefined;
    }
    if (row.category.id === id) {
      below = row.depth;
      return false;
    }
    return true;
  });
};

/**
 * The depths a category can take in a gap of `rows`. It can be a child of the row above, or close
 * off levels down to the depth of the row below, which would otherwise lose its parent.
 */
export const dropDepths = (gap: number, rows: Array<OutlineRow>): DepthRange => {
  const lowest = rows[gap]?.depth ?? 0;
  const above = gap > 0 ? rows[gap - 1] : undefined;
  const highest = above === undefined ? 0 : above.depth + 1;
  return { lowest, highest: Math.max(lowest, highest) };
};

/** Where a category dropped in gap `gap` of `rows` at `depth` lands. */
export const categoryDrop = (gap: number, depth: number, rows: Array<OutlineRow>): CategoryDrop => {
  for (const row of rows.slice(0, gap).reverse()) {
    if (row.depth === depth) {
      return { parentId: row.category.parentId, afterId: row.category.id };
    }
    if (row.depth < depth) {
      return { parentId: row.category.id, afterId: null };
    }
  }
  return { parentId: null, afterId: null };
};

// Fractional indexes sort by character code, as Postgres's "C" collation does, not by locale.
const byPosition = (a: Category, b: Category): number => {
  if (a.position === b.position) {
    return a.id < b.id ? -1 : 1;
  }
  return a.position < b.position ? -1 : 1;
};

/** The position that puts category `id` where `drop` says, among its new siblings. */
export const categoryPosition = (
  id: string,
  drop: CategoryDrop,
  categories: Array<Category>,
): string => {
  const siblings = categories
    .filter(
      (category) => category.parentId === drop.parentId && category.id !== id && !category.isInbox,
    )
    .sort(byPosition);
  const slot = drop.afterId === null ? 0 : siblings.findIndex((c) => c.id === drop.afterId) + 1;
  return generateKeyBetween(siblings[slot - 1]?.position ?? null, siblings[slot]?.position ?? null);
};
