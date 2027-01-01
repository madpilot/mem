import { CamelCasePlugin, Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DatabaseConfig, TlsConfig } from './config.js';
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
  ssl: ssl(config.tls),
  types,
});

const ssl = (tls: TlsConfig): pg.ClientConfig['ssl'] => {
  switch (tls.mode) {
    case TlsMode.VerifyFull:
      return { ca: tls.ca, ...tls.clientCertificate, rejectUnauthorized: true };
    case TlsMode.Require:
      return { ...tls.clientCertificate, rejectUnauthorized: false };
    case TlsMode.Disable:
      return false;
  }
};

// node-postgres waits forever for a free connection by default, so one request holding connections
// while it waits for another would hang the whole server. Failing is better than hanging.
const POOL_WAIT_MS = 10_000;

/**
 * Opens a connection pool. Columns are camelCase in TypeScript and snake_case in Postgres.
 * `onIdleError` hears of an idle connection that dropped, as when Postgres restarts.
 */
export const createDatabase = (
  config: DatabaseConfig,
  onIdleError: (error: Error) => void = () => undefined,
): Kysely<Database> => {
  const pool = new pg.Pool({ ...connectionConfig(config), connectionTimeoutMillis: POOL_WAIT_MS });
  // The pool already drops the broken connection and opens a new one for the next query. With no
  // listener, though, Node treats the pool's `error` event as uncaught and the process exits.
  pool.on('error', onIdleError);
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
    // Only column names are converted. Keys inside JSON columns, such as oidc-provider payloads,
    // must come back exactly as they were written.
    plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
  });
};
