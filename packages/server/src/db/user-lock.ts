import { sql } from 'kysely';
import type { Transaction } from 'kysely';
import type { Database } from './schema.js';

/**
 * The first key of the per-user write lock. The touch_synced_row trigger takes the same lock, so
 * the two must stay equal.
 */
export const USER_WRITE_LOCK = 7_301_002;

/**
 * Locks the user's synced rows for writing until the transaction ends. Every transaction that
 * writes a synced row takes it before any row lock.
 *
 * It does two jobs. Each write takes its `seq` when the row is written, not when it commits, so
 * without it a later write could commit first and a client pulling in between would skip the
 * earlier one for good; holding the lock to commit makes a user's `seq` order the commit order.
 * And it runs a user's category moves one at a time, so two moves can't each pass the cycle check
 * and make a cycle together. Taking it before any row lock keeps the order the same everywhere,
 * so it can't deadlock. One user's writes are rare enough that running them one at a time costs
 * nothing.
 */
export const lockUserWrites = async (trx: Transaction<Database>, userId: string): Promise<void> => {
  await sql`SELECT pg_advisory_xact_lock(${USER_WRITE_LOCK}, hashtext(${userId}))`.execute(trx);
};
