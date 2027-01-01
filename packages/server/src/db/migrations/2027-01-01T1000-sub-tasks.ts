import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A task can sit under another task of the same user, one level deep. The depth and the shared
// category are kept by the application, because a check constraint can't look at another row.
// Purging a parent's tombstone clears the column on any row still pointing at it, rather than
// failing the purge.
export const subTasks: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE tasks
        ADD COLUMN parent_task_id uuid,
        ADD CONSTRAINT tasks_parent FOREIGN KEY (user_id, parent_task_id)
          REFERENCES tasks (user_id, id) ON DELETE SET NULL (parent_task_id),
        ADD CONSTRAINT tasks_not_own_parent CHECK (parent_task_id <> id)
    `.execute(db);
    await sql`
      CREATE INDEX tasks_children ON tasks (user_id, parent_task_id)
        WHERE parent_task_id IS NOT NULL AND deleted_at IS NULL
    `.execute(db);
  },
};
