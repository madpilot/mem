/** How a click on a task changes what's picked, as on the Mac. */
export enum Click {
  /** Picks only this task. */
  Plain = 'plain',
  /** Adds or removes this task, as Command-click does. */
  Toggle = 'toggle',
  /** Adds every task from the anchor to this one, as Shift-click does. */
  Extend = 'extend',
}

/** The tasks picked in a list: one open task, or several for a bulk change. */
export type ListSelection = {
  ids: ReadonlySet<string>;
  /** Where a Shift-click range and the arrow keys start from: the last task picked on its own. */
  anchor: string | undefined;
  /** The far end of a range grown from the keyboard, which moves while the anchor stays put. */
  end: string | undefined;
};

export const NO_SELECTION: ListSelection = { ids: new Set(), anchor: undefined, end: undefined };

const only = (id: string): ListSelection => ({ ids: new Set([id]), anchor: id, end: undefined });

const clamp = (index: number, order: Array<string>): number =>
  Math.min(Math.max(index, 0), order.length - 1);

const between = (order: Array<string>, from: number, to: number): ReadonlySet<string> =>
  new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1));

/** The task to show on its own, when exactly one is picked. */
export const singleOf = (selection: ListSelection): string | undefined =>
  selection.ids.size === 1 ? [...selection.ids][0] : undefined;

/** Applies a click on `id`, where `order` is the list's tasks as shown. */
export const clickTask = (
  selection: ListSelection,
  id: string,
  click: Click,
  order: Array<string>,
): ListSelection => {
  switch (click) {
    case Click.Plain:
      return only(id);
    case Click.Toggle: {
      const ids = new Set(selection.ids);
      if (ids.has(id)) {
        ids.delete(id);
      } else {
        ids.add(id);
      }
      return { ids, anchor: id, end: undefined };
    }
    case Click.Extend: {
      const from = selection.anchor === undefined ? -1 : order.indexOf(selection.anchor);
      const to = order.indexOf(id);
      // With nothing to extend from, Shift-click picks like a plain click, as in Finder.
      if (from === -1 || to === -1) {
        return only(id);
      }
      // The anchor stays put, so a second Shift-click grows the same range.
      return {
        ids: new Set([...selection.ids, ...between(order, from, to)]),
        anchor: selection.anchor,
        end: undefined,
      };
    }
  }
};

/**
 * Picks the task `offset` places from the anchor, as the arrow keys do. With no anchor in the
 * list, moving down starts at the top and moving up at the bottom.
 */
export const stepSelection = (
  selection: ListSelection,
  offset: number,
  order: Array<string>,
): ListSelection => {
  if (order.length === 0) {
    return selection;
  }
  const index = selection.anchor === undefined ? -1 : order.indexOf(selection.anchor);
  if (index === -1) {
    return only(order[offset > 0 ? 0 : order.length - 1] ?? '');
  }
  return only(order[clamp(index + offset, order)] ?? '');
};

/**
 * Grows or shrinks the range from the anchor by `offset` places, as Shift and an arrow key do.
 * With no anchor in the list it picks as a plain step does.
 */
export const extendSelection = (
  selection: ListSelection,
  offset: number,
  order: Array<string>,
): ListSelection => {
  const from = selection.anchor === undefined ? -1 : order.indexOf(selection.anchor);
  if (from === -1) {
    return stepSelection(selection, offset, order);
  }
  const current = selection.end === undefined ? from : order.indexOf(selection.end);
  const to = clamp((current === -1 ? from : current) + offset, order);
  return { ids: between(order, from, to), anchor: selection.anchor, end: order[to] };
};
