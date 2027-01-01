import type { FieldClocks } from '../db/schema.js';
import type { HybridClock } from './hlc.js';

/**
 * Stamps each of `fields`, named as the API names them, with one new HLC stamp. The stamps of
 * other fields in `current` are kept, and the new stamp sorts after all of them.
 */
export const stampFields = (
  hlc: HybridClock,
  fields: Iterable<string>,
  current: FieldClocks = {},
): FieldClocks => {
  const stamp = hlc.tick(Object.values(current));
  const clocks: FieldClocks = { ...current };
  for (const field of fields) {
    clocks[field] = stamp;
  }
  return clocks;
};
