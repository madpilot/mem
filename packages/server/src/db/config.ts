/** How the server secures its connection to Postgres. */
export enum TlsMode {
  /** TLS, with the server certificate checked against a pinned CA and the host name. */
  VerifyFull = 'verify-full',
  /** TLS, without checking the server certificate. Encrypts, but doesn't stop impersonation. */
  Require = 'require',
  /** No TLS. */
  Disable = 'disable',
}

/** A certificate and key the server presents to Postgres, for mutual TLS. */
export type ClientCertificate = {
  /** The PEM-encoded client certificate. Postgres matches its common name to the role. */
  cert: string;
  /** The PEM-encoded private key for `cert`. */
  key: string;
};

/** TLS settings for the database connection. */
export type TlsConfig =
  | {
      mode: TlsMode.VerifyFull;
      /** The PEM-encoded CA certificate the server's certificate must chain to. */
      ca: string;
      /** Present only when Postgres asks for a client certificate. */
      clientCertificate?: ClientCertificate;
    }
  | {
      mode: TlsMode.Require;
      /** Present only when Postgres asks for a client certificate. */
      clientCertificate?: ClientCertificate;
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
  /** Undefined when Postgres authenticates the role by its client certificate alone. */
  password: string | undefined;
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
  [TlsMode.Require]: TlsMode.Require,
  [TlsMode.Disable]: TlsMode.Disable,
};

const DEFAULT_PORT = 5432;
const DEFAULT_DATABASE = 'mem';

/**
 * Reads the database settings from the environment. Certificates and keys are read from files,
 * so they can come from Docker secrets. The password can come from a file or from the environment.
 *
 * - `DATABASE_HOST` (required)
 * - `DATABASE_PORT` (default 5432)
 * - `DATABASE_NAME` (default `mem`)
 * - `DATABASE_USER` (required)
 * - `DATABASE_PASSWORD`, or `DATABASE_PASSWORD_FILE` (one is required, unless a client
 *   certificate is set). `DATABASE_PASSWORD` wins when both are set.
 * - `DATABASE_TLS` (`disable`, the default, `require` or `verify-full`)
 * - `DATABASE_CA_FILE` (required with `verify-full`)
 * - `DATABASE_CLIENT_CERT_FILE` and `DATABASE_CLIENT_KEY_FILE` (optional, both or neither, and
 *   not with `disable`): the client certificate and key for mutual TLS
 */
export const loadDatabaseConfig = (env: Environment, readSecret: ReadSecret): DatabaseConfig => {
  const host = required(env, 'DATABASE_HOST');
  const user = required(env, 'DATABASE_USER');
  const tlsConfig = tls(env, readSecret);

  return {
    host,
    port: port(env.DATABASE_PORT),
    database: env.DATABASE_NAME ?? DEFAULT_DATABASE,
    user,
    password: password(env, tlsConfig, readSecret),
    tls: tlsConfig,
  };
};

const isSet = (env: Environment, name: string): boolean => (env[name] ?? '') !== '';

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

const password = (
  env: Environment,
  tlsConfig: TlsConfig,
  readSecret: ReadSecret,
): string | undefined => {
  const value = env.DATABASE_PASSWORD;
  if (value !== undefined && value !== '') {
    return value;
  }
  if (isSet(env, 'DATABASE_PASSWORD_FILE')) {
    return readSecret(required(env, 'DATABASE_PASSWORD_FILE'));
  }
  if (tlsConfig.mode !== TlsMode.Disable && tlsConfig.clientCertificate !== undefined) {
    return undefined;
  }
  throw new DatabaseConfigError('DATABASE_PASSWORD or DATABASE_PASSWORD_FILE must be set');
};

const CLIENT_CERTIFICATE_SETTINGS = ['DATABASE_CLIENT_CERT_FILE', 'DATABASE_CLIENT_KEY_FILE'];

const clientCertificate = (
  env: Environment,
  readSecret: ReadSecret,
): ClientCertificate | undefined => {
  const given = CLIENT_CERTIFICATE_SETTINGS.filter((name) => isSet(env, name));
  if (given.length === 0) {
    return undefined;
  }
  if (given.length < CLIENT_CERTIFICATE_SETTINGS.length) {
    throw new DatabaseConfigError(
      'Set both DATABASE_CLIENT_CERT_FILE and DATABASE_CLIENT_KEY_FILE, or neither',
    );
  }
  return {
    cert: readSecret(required(env, 'DATABASE_CLIENT_CERT_FILE')),
    key: readSecret(required(env, 'DATABASE_CLIENT_KEY_FILE')),
  };
};

// verify-full used to be the default. A deployment that relied on it, with a CA or client
// certificate set, would otherwise drop to plain text on upgrade without anyone noticing.
const refuseSilentDowngrade = (env: Environment): void => {
  const tlsSettings = ['DATABASE_CA_FILE', ...CLIENT_CERTIFICATE_SETTINGS];
  const given = tlsSettings.find((name) => isSet(env, name));
  if (given !== undefined) {
    throw new DatabaseConfigError(
      `${given} is set but DATABASE_TLS isn't, and TLS is off by default: set DATABASE_TLS=verify-full`,
    );
  }
};

const tls = (env: Environment, readSecret: ReadSecret): TlsConfig => {
  if (!isSet(env, 'DATABASE_TLS')) {
    refuseSilentDowngrade(env);
  }
  const value = isSet(env, 'DATABASE_TLS') ? required(env, 'DATABASE_TLS') : TlsMode.Disable;
  const mode = TLS_MODES[value];

  if (mode === TlsMode.VerifyFull) {
    const ca = readSecret(required(env, 'DATABASE_CA_FILE'));
    const certificate = clientCertificate(env, readSecret);
    if (certificate === undefined) {
      return { mode: TlsMode.VerifyFull, ca };
    }
    return { mode: TlsMode.VerifyFull, ca, clientCertificate: certificate };
  }

  if (mode === TlsMode.Require) {
    const certificate = clientCertificate(env, readSecret);
    if (certificate === undefined) {
      return { mode: TlsMode.Require };
    }
    return { mode: TlsMode.Require, clientCertificate: certificate };
  }

  if (mode === TlsMode.Disable) {
    if (CLIENT_CERTIFICATE_SETTINGS.some((name) => isSet(env, name))) {
      throw new DatabaseConfigError(
        'A client certificate needs TLS: DATABASE_TLS must not be disable',
      );
    }
    return { mode: TlsMode.Disable };
  }

  throw new DatabaseConfigError(
    `DATABASE_TLS must be verify-full, require or disable, not "${value}"`,
  );
};
