import type { Transaction } from 'kysely';
import type { components } from '../api/generated/schema.js';
import { badRequest } from '../api/problem.js';
import type { Database } from '../db/schema.js';
import type { HybridClock } from './hlc.js';

export type Schemas = components['schemas'];

/** The IDs of the rows a push wrote or looked at, per entity, so it can return them. */
export type Touched = {
  categories: Set<string>;
  tasks: Set<string>;
  alarms: Set<string>;
  places: Set<string>;
  focusProfiles: Set<string>;
};

/** What every operation in one push shares. */
export type PushContext = {
  trx: Transaction<Database>;
  userId: string;
  hlc: HybridClock;
  now: Date;
  touched: Touched;
};

export const emptyTouched = (): Touched => ({
  categories: new Set(),
  tasks: new Set(),
  alarms: new Set(),
  places: new Set(),
  focusProfiles: new Set(),
});

// IDs are UUIDv7 and generated on the device, so this only happens if a client reuses one.
export const idTaken = (entity: string): Error =>
  badRequest(`That ID already belongs to something that isn't this user's ${entity}.`);

export const toDate = (instant: string | null): Date | null =>
  instant === null ? null : new Date(instant);
