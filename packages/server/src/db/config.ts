/** How the server secures its connection to Postgres. */
export enum TlsMode {
  /** TLS, with the server certificate checked against a pinned CA and the host name. */
  VerifyFull = 'verify-full',
  /** No TLS. Only allowed for a database on the same machine. */
  Disable = 'disable',
}

/** TLS settings for the database connection. */
export type TlsConfig =
  | {
      mode: TlsMode.VerifyFull;
      /** The PEM-encoded CA certificate the server's certificate must chain to. */
      ca: string;
    }
  | {
      mode: TlsMode.Disable;
    };

/** Everything needed to connect to Postgres. */
export type DatabaseConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  tls: TlsConfig;
};

/** Environment variables, such as `process.env`. */
export type Environment = Record<string, string | undefined>;

/** Reads a secret file, such as a Docker secret, and returns its contents. */
export type ReadSecret = (path: string) => string;

/** Thrown when the database settings are missing or unsafe. */
export class DatabaseConfigError extends Error {
  override name = 'DatabaseConfigError';
}

const TLS_MODES: Record<string, TlsMode> = {
  [TlsMode.VerifyFull]: TlsMode.VerifyFull,
  [TlsMode.Disable]: TlsMode.Disable,
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'mem';

/**
 * Reads the database settings from the environment. Passwords and the CA certificate are read from
 * files, so they can come from Docker secrets rather than environment variables.
 *
 * - `DATABASE_HOST` (required)
 * - `DATABASE_PORT` (default 5432)
 * - `DATABASE_NAME` (default `mem`)
 * - `DATABASE_USER` (required)
 * - `DATABASE_PASSWORD_FILE` (required)
 * - `DATABASE_TLS` (`verify-full`, the default, or `disable` for a loopback host only)
 * - `DATABASE_CA_FILE` (required with `verify-full`)
 */
export const loadDatabaseConfig = (env: Environment, readSecret: ReadSecret): DatabaseConfig => {
  const host = required(env, 'DATABASE_HOST');
  const user = required(env, 'DATABASE_USER');
  const password = readSecret(required(env, 'DATABASE_PASSWORD_FILE'));

  return {
    host,
    port: port(env.DATABASE_PORT),
    database: env.DATABASE_NAME ?? DEFAULT_DATABASE,
    user,
    password,
    tls: tls(env, host, readSecret),
  };
};

const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new DatabaseConfigError(`${name} must be set`);
  }
  return value;
};

const port = (value: string | undefined): number => {
  if (value === undefined) {
    return DEFAULT_PORT;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new DatabaseConfigError(`DATABASE_PORT must be a port number, not "${value}"`);
  }
  return parsed;
};

const tls = (env: Environment, host: string, readSecret: ReadSecret): TlsConfig => {
  const value = env.DATABASE_TLS ?? TlsMode.VerifyFull;
  const mode = TLS_MODES[value];

  if (mode === TlsMode.VerifyFull) {
    return { mode: TlsMode.VerifyFull, ca: readSecret(required(env, 'DATABASE_CA_FILE')) };
  }

  if (mode === TlsMode.Disable) {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new DatabaseConfigError(
        `DATABASE_TLS=disable is only allowed for a loopback host, not "${host}"`,
      );
    }
    return { mode: TlsMode.Disable };
  }

  throw new DatabaseConfigError(`DATABASE_TLS must be verify-full or disable, not "${value}"`);
};
