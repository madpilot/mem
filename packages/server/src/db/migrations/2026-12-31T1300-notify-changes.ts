import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';
import { USER_WRITE_LOCK } from '../user-lock.js';

// Every synced write announces its seq on the `changes` channel. It's sent from the trigger, not
// from the server's code, so writes from other instances, the migrate container or psql are
// announced too. Postgres holds the notification until the transaction commits, and drops it if
// the transaction rolls back.
export const notifyChanges: Migration = {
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
          PERFORM pg_notify('changes', NEW.user_id::text || ':' || NEW.seq::text);
          RETURN NEW;
        END
        $$
    `.execute(db);
  },
};
