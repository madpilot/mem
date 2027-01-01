import { describe, expect, it } from 'vitest';
import {
  Click,
  NO_SELECTION,
  clickTask,
  extendSelection,
  singleOf,
  stepSelection,
} from './list-selection.js';
import type { ListSelection } from './list-selection.js';

const ORDER = ['a', 'b', 'c', 'd', 'e'];
const picked = (selection: ListSelection) => [...selection.ids].sort();

describe('clickTask', () => {
  describe('with b picked', () => {
    const selection = clickTask(NO_SELECTION, 'b', Click.Plain, ORDER);

    it('picks only the task a plain click lands on', () => {
      expect(picked(clickTask(selection, 'd', Click.Plain, ORDER))).toEqual(['d']);
    });

    it('adds and removes tasks on Command-click', () => {
      const both = clickTask(selection, 'd', Click.Toggle, ORDER);

      expect(picked(both)).toEqual(['b', 'd']);
      expect(picked(clickTask(both, 'b', Click.Toggle, ORDER))).toEqual(['d']);
    });

    it('picks the range from the anchor on Shift-click', () => {
      expect(picked(clickTask(selection, 'd', Click.Extend, ORDER))).toEqual(['b', 'c', 'd']);
    });

    it('is a single task', () => {
      expect(singleOf(selection)).toBe('b');
    });
  });

  describe('with nothing picked', () => {
    it('picks like a plain click on Shift-click', () => {
      expect(picked(clickTask(NO_SELECTION, 'c', Click.Extend, ORDER))).toEqual(['c']);
    });
  });
});

describe('stepSelection', () => {
  it('starts at the top going down, and the bottom going up', () => {
    expect(picked(stepSelection(NO_SELECTION, 1, ORDER))).toEqual(['a']);
    expect(picked(stepSelection(NO_SELECTION, -1, ORDER))).toEqual(['e']);
  });

  it('moves from the anchor, and stops at the ends', () => {
    const atB = clickTask(NO_SELECTION, 'b', Click.Plain, ORDER);

    expect(picked(stepSelection(atB, 1, ORDER))).toEqual(['c']);
    expect(picked(stepSelection(atB, -5, ORDER))).toEqual(['a']);
  });
});

describe('extendSelection', () => {
  it('grows the range from the anchor, then shrinks it back', () => {
    const atB = clickTask(NO_SELECTION, 'b', Click.Plain, ORDER);
    const grown = extendSelection(extendSelection(atB, 1, ORDER), 1, ORDER);

    expect(picked(grown)).toEqual(['b', 'c', 'd']);
    expect(picked(extendSelection(grown, -1, ORDER))).toEqual(['b', 'c']);
  });

  it('crosses the anchor to grow the other way', () => {
    const atC = clickTask(NO_SELECTION, 'c', Click.Plain, ORDER);

    expect(picked(extendSelection(atC, -2, ORDER))).toEqual(['a', 'b', 'c']);
  });
});
