import type { Category } from './api.js';

export enum SuggestionKind {
  Category = 'category',
  Priority = 'priority',
}

/** One thing quick add offers to finish the word being typed. */
export type Suggestion = {
  kind: SuggestionKind;
  label: string;
  /** What replaces the word, including the space after it. */
  insert: string;
  depth: number;
  category: Category | undefined;
  priority: number | undefined;
};

/** The suggestions for the word at the caret, and where that word is. */
export type SuggestionQuery = {
  start: number;
  end: number;
  suggestions: Array<Suggestion>;
};

/** A category as the outline lists it, Inbox first. */
export type CategoryRow = {
  category: Category;
  depth: number;
};

const PRIORITIES = [1, 2, 3, 4];

const startsWord = (text: string, index: number): boolean =>
  index === 0 || /\s/.test(text.charAt(index - 1));

const priorityQuery = (text: string, caret: number): SuggestionQuery | undefined => {
  const start = text.lastIndexOf('!!', caret - 2);
  if (start === -1 || !startsWord(text, start)) {
    return undefined;
  }
  // A digit finishes the token, so Return adds the task rather than picking what's already there.
  if (text.slice(start + 2, caret) !== '') {
    return undefined;
  }
  const suggestions = PRIORITIES.map((priority) => ({
    kind: SuggestionKind.Priority,
    label: `Priority ${String(priority)}`,
    insert: `!!${String(priority)} `,
    depth: 0,
    category: undefined,
    priority,
  }));
  return { start, end: caret, suggestions };
};

const categoryQuery = (
  text: string,
  caret: number,
  rows: Array<CategoryRow>,
): SuggestionQuery | undefined => {
  const start = text.lastIndexOf('#', caret - 1);
  if (start === -1 || !startsWord(text, start)) {
    return undefined;
  }
  // Category names can hold spaces, so the word runs from the # to the caret.
  const typed = text.slice(start + 1, caret).toLocaleLowerCase();
  const suggestions = rows
    .filter(({ category }) => category.name.toLocaleLowerCase().startsWith(typed))
    .filter(({ category }) => category.name.toLocaleLowerCase() !== typed || typed === '')
    .map(({ category, depth }) => ({
      kind: SuggestionKind.Category,
      label: category.name,
      insert: `#${category.name} `,
      depth,
      category,
      priority: undefined,
    }));
  return suggestions.length === 0 ? undefined : { start, end: caret, suggestions };
};

/**
 * What to suggest for the word being typed: priorities after `!!` and categories after `#`, as
 * the apps suggest them. Undefined when the caret isn't in such a word.
 */
export const suggestionsAt = (
  text: string,
  caret: number,
  rows: Array<CategoryRow>,
): SuggestionQuery | undefined => {
  const queries = [priorityQuery(text, caret), categoryQuery(text, caret, rows)].filter(
    (query) => query !== undefined,
  );
  // The word nearest the caret is the one being typed.
  return queries.sort((a, b) => b.start - a.start)[0];
};

export type Completed = {
  text: string;
  caret: number;
};

/** The text with the word replaced by the suggestion, and where the caret goes after it. */
export const complete = (
  text: string,
  query: SuggestionQuery,
  suggestion: Suggestion,
): Completed => {
  const before = text.slice(0, query.start) + suggestion.insert;
  return { text: before + text.slice(query.end).replace(/^ /, ''), caret: before.length };
};
