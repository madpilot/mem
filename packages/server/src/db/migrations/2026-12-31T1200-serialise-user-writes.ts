import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';
import { USER_WRITE_LOCK } from '../user-lock.js';

// Each synced row takes its seq when it's written, not when its transaction commits. The server
// takes the per-user write lock before writing (see lockUserWrites), so seq follows commit order.
// The trigger takes the same lock too, so a write that skipped it, such as one from psql, still
// can't commit out of order. Re-taking a lock the transaction already holds is free.
export const serialiseUserWrites: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE OR REPLACE FUNCTION touch_synced_row() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = mem, pg_temp
        AS $$
        BEGIN
          PERFORM pg_advisory_xact_lock(${sql.lit(USER_WRITE_LOCK)}, hashtext(NEW.user_id::text));
          NEW.seq := nextval('change_seq');
          NEW.updated_at := now();
          RETURN NEW;
        END
        $$
    `.execute(db);
  },
};
