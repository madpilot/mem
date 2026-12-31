import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { Kysely } from 'kysely';
import { TlsMode } from '../../src/db/config.js';
import type { DatabaseConfig } from '../../src/db/config.js';
import { createDatabase } from '../../src/db/connect.js';
import { migrateToLatest } from '../../src/db/migrate.js';
import type { Database } from '../../src/db/schema.js';

const POSTGRES_IMAGE = 'postgres:18-alpine';
const ROLES_SQL = fileURLToPath(new URL('../../db/roles.sql', import.meta.url));

/** A migrated database, with a connection for each role. */
export type TestDatabase = {
  /** Connected as the runtime role, as the server is. */
  app: Kysely<Database>;
  /** How to connect as the runtime role, for connections outside the pool. */
  appConfig: DatabaseConfig;
  /** Connected as the migration role. */
  migrator: Kysely<Database>;
  stop: () => Promise<void>;
};

/** Starts Postgres, creates the roles with the production script, and runs every migration. */
export const startDatabase = async (): Promise<TestDatabase> => {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('mem')
    .withCopyFilesToContainer([{ source: ROLES_SQL, target: '/tmp/roles.sql' }])
    .start();

  const roles = await container.exec([
    'psql',
    '-v',
    'ON_ERROR_STOP=1',
    '-v',
    'database=mem',
    '-v',
    'migrator_password=migrator',
    '-v',
    'app_password=app',
    '-U',
    container.getUsername(),
    '-d',
    'mem',
    '-f',
    '/tmp/roles.sql',
  ]);
  if (roles.exitCode !== 0) {
    throw new Error(`roles.sql failed: ${roles.output}`);
  }

  const configFor = (user: string, password: string): DatabaseConfig => ({
    host: container.getHost(),
    port: container.getPort(),
    database: 'mem',
    user,
    password,
    tls: { mode: TlsMode.Disable },
  });

  const migrator = createDatabase(configFor('mem_migrator', 'migrator'));
  await migrateToLatest(migrator);
  const appConfig = configFor('mem_app', 'app');
  const app = createDatabase(appConfig);

  return {
    app,
    appConfig,
    migrator,
    stop: async () => {
      await app.destroy();
      await migrator.destroy();
      await container.stop();
    },
  };
};
