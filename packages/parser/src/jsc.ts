import { MatchKind, parse } from './index.js';
import type { CategoryName } from './index.js';

/** What the Swift bridge sends, as JSON. `now` is an ISO 8601 instant. */
type BridgeInput = {
  text: string;
  now: string;
  tz: string;
  categories: Array<CategoryName>;
  skip?: Array<MatchKind>;
};

/** What the Swift bridge gets back, as JSON: a draft, or the reason there isn't one. */
type BridgeOutput =
  { ok: true; draft: ReturnType<typeof parse> } | { ok: false; error: string; rangeError: boolean };

const MATCH_KINDS = new Set<unknown>(Object.values(MatchKind));

const isCategory = (value: unknown): value is CategoryName =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof value.id === 'string' &&
  'name' in value &&
  typeof value.name === 'string';

const isMatchKind = (value: unknown): value is MatchKind => MATCH_KINDS.has(value);

const isBridgeInput = (value: unknown): value is BridgeInput =>
  typeof value === 'object' &&
  value !== null &&
  'text' in value &&
  typeof value.text === 'string' &&
  'now' in value &&
  typeof value.now === 'string' &&
  'tz' in value &&
  typeof value.tz === 'string' &&
  'categories' in value &&
  Array.isArray(value.categories) &&
  value.categories.every(isCategory) &&
  (!('skip' in value) ||
    value.skip === undefined ||
    (Array.isArray(value.skip) && value.skip.every(isMatchKind)));

// JavaScriptCore entry point. Strings cross the bridge, not objects, so Swift decodes the result
// with Codable instead of walking JSValues. A RangeError (an unknown time zone) is reported, not
// thrown, so Swift can tell it from a bug.
const memParse = (json: string): string => {
  const input: unknown = JSON.parse(json);
  if (!isBridgeInput(input)) {
    return JSON.stringify({ ok: false, error: 'Malformed parser input.', rangeError: false });
  }
  let output: BridgeOutput;
  try {
    output = {
      ok: true,
      draft: parse({ ...input, now: new Date(input.now) }),
    };
  } catch (error) {
    output = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      rangeError: error instanceof RangeError,
    };
  }
  return JSON.stringify(output);
};

Object.assign(globalThis, { memParse });
