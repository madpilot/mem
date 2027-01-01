import { describe, expect, it } from 'vitest';
import { complete, suggestionsAt } from './suggestions.js';
import type { CategoryRow } from './suggestions.js';
import { buildCategory } from './test/fixtures.js';

const rows: Array<CategoryRow> = [
  { category: buildCategory({ name: 'Inbox', isInbox: true }), depth: 0 },
  { category: buildCategory({ name: 'Work' }), depth: 0 },
  { category: buildCategory({ name: 'Weekend jobs' }), depth: 1 },
  { category: buildCategory({ name: 'Home' }), depth: 0 },
];

const labels = (text: string, caret = text.length) =>
  suggestionsAt(text, caret, rows)?.suggestions.map((suggestion) => suggestion.label);

describe('suggestionsAt', () => {
  it('offers every priority after !!', () => {
    expect(labels('Call Sam !!')).toEqual(['Priority 1', 'Priority 2', 'Priority 3', 'Priority 4']);
  });

  it('offers nothing once the priority is typed', () => {
    expect(labels('Call Sam !!2')).toBeUndefined();
  });

  it('ignores !! inside a word', () => {
    expect(labels('Wow!!')).toBeUndefined();
  });

  it('offers categories starting with what follows #, ignoring case', () => {
    expect(labels('Mow the lawn #w')).toEqual(['Work', 'Weekend jobs']);
  });

  it('keeps matching a name with a space in it', () => {
    expect(labels('Mow #weekend j')).toEqual(['Weekend jobs']);
  });

  it('stops once the word is past any name', () => {
    expect(labels('Mow #Work then rest')).toBeUndefined();
  });

  it('looks at the word under the caret, not the end of the text', () => {
    expect(labels('Mow #ho tomorrow', 7)).toEqual(['Home']);
  });
});

describe('complete', () => {
  it('replaces the word and puts the caret after the space', () => {
    const query = suggestionsAt('Mow #wee', 8, rows);
    const suggestion = query?.suggestions[0];
    if (query === undefined || suggestion === undefined) {
      throw new Error('expected a suggestion');
    }

    expect(complete('Mow #wee', query, suggestion)).toEqual({
      text: 'Mow #Weekend jobs ',
      caret: 18,
    });
  });
});
