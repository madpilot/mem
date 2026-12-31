import { badRequest } from '../api/problem.js';
import type { FieldClocks } from '../db/schema.js';
import { MAX_DRIFT_MS } from './hlc.js';

/** The fields of one operation that won, and the field clocks the row has once they're applied. */
export type Merge = {
  accepted: ReadonlySet<string>;
  clocks: FieldClocks;
};

const physicalMs = (stamp: string): number => Number(stamp.slice(0, 16));

/**
 * Checks that an operation stamps every field it writes, and that no stamp is further ahead of the
 * server's clock than clocks drift. A far-future stamp would win every later write to its field.
 */
export const assertStamped = (fields: object, clocks: FieldClocks, now: Date): void => {
  for (const field of Object.keys(fields)) {
    const stamp = clocks[field];
    if (stamp === undefined) {
      throw badRequest(`clocks has no stamp for ${field}.`);
    }
    if (physicalMs(stamp) > now.getTime() + MAX_DRIFT_MS) {
      throw badRequest(`The stamp for ${field} is too far in the future. Check the device clock.`);
    }
  }
};

/**
 * Per-field last-writer-wins: a field is written only if its incoming stamp sorts after the one
 * stored. A retried operation carries the same stamps, so it changes nothing.
 */
export const merge = (fields: object, incoming: FieldClocks, current: FieldClocks): Merge => {
  const accepted = new Set<string>();
  const clocks: FieldClocks = { ...current };
  for (const field of Object.keys(fields)) {
    const stamp = incoming[field];
    const stored = current[field];
    if (stamp !== undefined && (stored === undefined || stamp > stored)) {
      accepted.add(field);
      clocks[field] = stamp;
    }
  }
  return { accepted, clocks };
};
