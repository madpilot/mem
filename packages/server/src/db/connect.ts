import { CamelCasePlugin, Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DatabaseConfig } from './config.js';
import { TlsMode } from './config.js';
import type { Database } from './schema.js';

// node-postgres turns `date` into a JavaScript Date at local midnight, which shifts the day in some
// time zones. Floating dates and times stay as the strings Postgres sends. These overrides apply to
// this pool only, not to node-postgres globally.
const types = new pg.TypeOverrides();
const keepString = (value: string): string => value;
types.setTypeParser(pg.types.builtins.DATE, keepString);
types.setTypeParser(pg.types.builtins.TIME, keepString);

/** Connection settings for node-postgres, for the pool and for single connections alike. */
export const connectionConfig = (config: DatabaseConfig): pg.ClientConfig => ({
  host: config.host,
  port: config.port,
  database: config.database,
  user: config.user,
  password: config.password,
  ssl:
    config.tls.mode === TlsMode.VerifyFull
      ? { ca: config.tls.ca, rejectUnauthorized: true }
      : false,
  types,
});

/** Opens a connection pool. Columns are camelCase in TypeScript and snake_case in Postgres. */
export const createDatabase = (config: DatabaseConfig): Kysely<Database> =>
  new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool(connectionConfig(config)) }),
    // Only column names are converted. Keys inside JSON columns, such as oidc-provider payloads,
    // must come back exactly as they were written.
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
