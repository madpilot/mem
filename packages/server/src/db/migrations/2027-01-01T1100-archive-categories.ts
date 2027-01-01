import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// An archived category keeps its tasks and stays in the change feed. Its sub-categories keep their
// own value, so unarchiving the parent brings back the tree as it was.
export const archiveCategories: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE categories ADD COLUMN archived_at timestamptz`.execute(db);
  },
};
