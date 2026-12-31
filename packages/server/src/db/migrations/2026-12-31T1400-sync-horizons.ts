import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// The highest seq of any tombstone purged for each user. A device whose cursor is below it may have
// missed a delete, so it must resync from scratch.
export const syncHorizons: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE TABLE sync_horizons (
        user_id uuid PRIMARY KEY REFERENCES users (id),
        purged_seq bigint NOT NULL
      )
    `.execute(db);
  },
};
