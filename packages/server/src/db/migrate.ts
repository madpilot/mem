import type { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';
import type { MigrationResult } from 'kysely/migration';
import { migrations } from './migrations/index.js';
import type { Database } from './schema.js';

// The migration history lives outside the `mem` schema, where the runtime role has no access.
const MIGRATION_SCHEMA = 'mem_meta';

/** Thrown when a migration fails. Earlier migrations in the same run stay applied. */
export class MigrationError extends Error {
  override name = 'MigrationError';
}

/** Runs every migration that hasn't run yet, in order. Connect as the migration role. */
export const migrateToLatest = async (db: Kysely<Database>): Promise<Array<MigrationResult>> => {
  const migrator = new Migrator({
    // Kysely's own migration tables use snake_case, which the camelCase plugin would rewrite.
    db: db.withoutPlugins(),
    provider: { getMigrations: () => Promise.resolve(migrations) },
    migrationTableSchema: MIGRATION_SCHEMA,
  });

  const { error, results } = await migrator.migrateToLatest();
  if (error !== undefined) {
    throw new MigrationError('Migration failed', { cause: error });
  }
  return results ?? [];
};
