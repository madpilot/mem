import * as chrono from 'chrono-node';
import type { ParsedResult } from 'chrono-node';

/** The shape of a do date or deadline. Matches `TaskDate` in the OpenAPI document. */
export enum DateKind {
  FloatingDate = 'floatingDate',
  FloatingDateTime = 'floatingDateTime',
  Instant = 'instant',
}

/** A calendar date that follows you across time zones. */
export type FloatingDate = {
  kind: DateKind.FloatingDate;
  /** `YYYY-MM-DD`. */
  date: string;
};

/** A wall-clock date and time that follows you across time zones. */
export type FloatingDateTime = {
  kind: DateKind.FloatingDateTime;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`, 24-hour. */
  time: string;
};

/** A fixed point in time. */
export type InstantDate = {
  kind: DateKind.Instant;
  /** RFC 3339, in UTC. */
  instant: string;
};

/** A do date or deadline. */
export type TaskDate = FloatingDate | FloatingDateTime | InstantDate;

/** What a recognised token set. */
export enum MatchKind {
  Category = 'category',
  Priority = 'priority',
  DoDate = 'doDate',
  Deadline = 'deadline',
}

/** A token the parser recognised and removed from the title. */
export type Match = {
  kind: MatchKind;
  /** Index of the token's first character in the input text. */
  start: number;
  /** Index just past the token's last character. */
  end: number;
  /** The token as it appears in the input text. */
  text: string;
};

/** A category the parser can match by name. */
export type CategoryName = {
  id: string;
  name: string;
};

/** Everything the parser needs to turn a line of text into a task draft. */
export type ParseInput = {
  text: string;
  /** The instant the text was entered. Relative dates count from here. */
  now: Date;
  /** The IANA time zone the text was entered in. Decides what "today" and "9am" mean. */
  tz: string;
  categories: Array<CategoryName>;
  /**
   * Kinds of match to leave in the title instead of applying. Clients use this to undo a single
   * match from the live preview.
   */
  skip?: Array<MatchKind>;
};

/** The task a line of text describes. */
export type TaskDraft = {
  /** The text with every applied match removed. Can be empty, which clients must refuse. */
  title: string;
  /** `null` means no category matched, and the task goes to the Inbox. */
  categoryId: string | null;
  /** 1 to 4. 3 when no priority was given. */
  priority: number;
  doDate: TaskDate | null;
  deadline: TaskDate | null;
  /** The applied matches, in text order. */
  matches: Array<Match>;
};

const DEFAULT_PRIORITY = 3;
const PRIORITY_TOKEN = /(?<=^|\s)!!([1-4])(?=\s|$)/;
const DEADLINE_KEYWORD = /(?<=^|\s)(?:due|by)\s+$/i;
// Removed with a do date, so "Lunch at noon" becomes "Lunch", not "Lunch at".
const DO_DATE_CONNECTOR = /(?<=^|\s)(?:at|on)\s+$/i;
const CATEGORY_END = /[\s.,;:!?)]/;
// chrono tags "in 15 minutes" this way, but not "in 3 days", which stays a floating date.
const RELATIVE_TIME_TAG = 'result/relativeDateAndTime';

type CategoryMatch = Match & {
  categoryId: string;
};

/** Turns one line of text into a task draft. Throws a `RangeError` for an unknown time zone. */
export const parse = (input: ParseInput): TaskDraft => {
  const skip = new Set(input.skip ?? []);
  const matches: Array<Match> = [];
  let masked = input.text;

  let categoryId: string | null = null;
  if (!skip.has(MatchKind.Category)) {
    const category = findCategory(input.text, input.categories);
    if (category !== undefined) {
      categoryId = category.categoryId;
      matches.push(withoutCategoryId(category));
      masked = mask(masked, category);
    }
  }

  let priority = DEFAULT_PRIORITY;
  if (!skip.has(MatchKind.Priority)) {
    const token = PRIORITY_TOKEN.exec(masked);
    if (token?.[1] !== undefined) {
      priority = Number(token[1]);
      const match = toMatch(MatchKind.Priority, input.text, token.index, token[0].length);
      matches.push(match);
      masked = mask(masked, match);
    }
  }

  const reference = wallClock(input.now, input.tz);
  const results = chrono.parse(masked, { instant: reference, timezone: 0 }, { forwardDate: true });

  let doDate: TaskDate | null = null;
  let deadline: TaskDate | null = null;
  for (const result of results) {
    const before = masked.slice(0, result.index);
    const deadlineKeyword = DEADLINE_KEYWORD.exec(before);

    if (deadlineKeyword !== null) {
      if (deadline !== null || skip.has(MatchKind.Deadline)) {
        continue;
      }
      deadline = toTaskDate(result, input.now, reference);
      matches.push(spanning(MatchKind.Deadline, input.text, deadlineKeyword.index, result));
    } else {
      if (doDate !== null || skip.has(MatchKind.DoDate)) {
        continue;
      }
      doDate = toTaskDate(result, input.now, reference);
      const connector = DO_DATE_CONNECTOR.exec(before);
      const start = connector === null ? result.index : connector.index;
      matches.push(spanning(MatchKind.DoDate, input.text, start, result));
    }
  }

  matches.sort((a, b) => a.start - b.start);

  return {
    title: removeMatches(input.text, matches),
    categoryId,
    priority,
    doDate,
    deadline,
    matches,
  };
};

const findCategory = (text: string, categories: Array<CategoryName>): CategoryMatch | undefined => {
  const longestFirst = [...categories].sort((a, b) => b.name.length - a.name.length);

  for (let hash = text.indexOf('#'); hash !== -1; hash = text.indexOf('#', hash + 1)) {
    const startsWord = hash === 0 || /\s/.test(text.charAt(hash - 1));
    if (!startsWord) {
      continue;
    }

    for (const category of longestFirst) {
      const end = hash + 1 + category.name.length;
      const candidate = text.slice(hash + 1, end);
      const endsWord = end === text.length || CATEGORY_END.test(text.charAt(end));
      if (endsWord && candidate.toLowerCase() === category.name.toLowerCase()) {
        return {
          kind: MatchKind.Category,
          start: hash,
          end,
          text: text.slice(hash, end),
          categoryId: category.id,
        };
      }
    }
  }

  return undefined;
};

const withoutCategoryId = (category: CategoryMatch): Match => ({
  kind: category.kind,
  start: category.start,
  end: category.end,
  text: category.text,
});

const toMatch = (kind: MatchKind, text: string, start: number, length: number): Match => ({
  kind,
  start,
  end: start + length,
  text: text.slice(start, start + length),
});

const spanning = (kind: MatchKind, text: string, start: number, result: ParsedResult): Match =>
  toMatch(kind, text, start, result.index + result.text.length - start);

// Blanking a match keeps every other index in the text valid, and stops chrono reading a category
// name such as "Friday plans" as a date.
const mask = (text: string, match: Match): string =>
  text.slice(0, match.start) + ' '.repeat(match.end - match.start) + text.slice(match.end);

const removeMatches = (text: string, matches: Array<Match>): string => {
  let title = text;
  for (const match of [...matches].reverse()) {
    title = title.slice(0, match.start) + ' ' + title.slice(match.end);
  }
  return title.replace(/\s+/g, ' ').trim();
};

/**
 * Returns the wall-clock time in `tz` as a UTC `Date`. chrono then parses in UTC, so the
 * components it returns are wall-clock values in `tz`, which is what floating dates need.
 */
const wallClock = (now: Date, tz: string): Date => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value);

  return new Date(
    Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
      now.getUTCMilliseconds(),
    ),
  );
};

const toTaskDate = (result: ParsedResult, now: Date, reference: Date): TaskDate => {
  const parsed = result.start.date();

  if (result.tags().has(RELATIVE_TIME_TAG)) {
    const offset = parsed.getTime() - reference.getTime();
    return { kind: DateKind.Instant, instant: new Date(now.getTime() + offset).toISOString() };
  }

  const iso = parsed.toISOString();
  const date = iso.slice(0, 10);
  if (result.start.isCertain('hour')) {
    return { kind: DateKind.FloatingDateTime, date, time: iso.slice(11, 16) };
  }
  return { kind: DateKind.FloatingDate, date };
};
