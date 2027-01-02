import { createPrivateKey } from 'node:crypto';
import type { JWKS } from 'oidc-provider';
import type { ApnsCredentials } from './push/apns.js';
import { loadDatabaseConfig } from './db/config.js';
import type { DatabaseConfig, Environment, ReadSecret } from './db/config.js';

/** Everything the server needs to start. */
export type ServerConfig = {
  /** The public origin, such as `https://mem.example.com`. Also the OAuth issuer. */
  publicUrl: URL;
  host: string;
  port: number;
  /**
   * How many proxies sit in front of the server. The client address is read this many entries from
   * the right of `X-Forwarded-For`, which the client can't forge. 0 ignores the header.
   */
  trustProxy: number;
  /** Keys that sign cookies. The first signs new cookies; the rest still verify old ones. */
  cookieKeys: Array<string>;
  /** Private keys that sign ID tokens. */
  jwks: JWKS;
  /** The 32-byte key that encrypts secrets at rest: TOTP secrets and the web app's tokens. */
  totpKey: Buffer;
  database: DatabaseConfig;
  /** APNs credentials for silent sync pushes. Without them the server sends none. */
  apns: ApnsCredentials | undefined;
};

/** Thrown when the server settings are missing or unsafe. */
export class ServerConfigError extends Error {
  override name = 'ServerConfigError';
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const TOTP_KEY_BYTES = 32;

/**
 * Reads the server settings from the environment. Each secret comes from its own variable, or from
 * a file its `_FILE` variable names, such as a Docker secret. The variable wins when both are set.
 *
 * - `MEM_PUBLIC_URL` (required; https unless the host is loopback)
 * - `MEM_HOST` (default `0.0.0.0`) and `MEM_PORT` (default 3000)
 * - `MEM_TRUST_PROXY`: the number of proxies in front of the server (default 0; 1 behind nginx-proxy)
 * - `MEM_COOKIE_KEYS` or `MEM_COOKIE_KEYS_FILE`: keys separated by commas or new lines
 * - `MEM_JWKS` or `MEM_JWKS_FILE`: a JSON Web Key Set of private signing keys
 * - `MEM_TOTP_KEY` or `MEM_TOTP_KEY_FILE`: 32 random bytes, base64-encoded
 * - `MEM_APNS_KEY` or `MEM_APNS_KEY_FILE`, `MEM_APNS_KEY_ID` and `MEM_APNS_TEAM_ID` (optional, all
 *   or none): the APNs `.p8` key, its ID and the Apple team ID. `MEM_APNS_TOPIC` is the iPhone
 *   app's bundle ID (default `au.id.eftos.myles.mem`); the Watch app's is this with `.watchkitapp`
 *   appended
 * - The `DATABASE_*` settings read by `loadDatabaseConfig`
 */
export const loadServerConfig = (env: Environment, readSecret: ReadSecret): ServerConfig => {
  return {
    publicUrl: publicUrl(required(env, 'MEM_PUBLIC_URL')),
    host: env.MEM_HOST ?? '0.0.0.0',
    port: Number(env.MEM_PORT ?? '3000'),
    trustProxy: proxyHops(env.MEM_TRUST_PROXY ?? '0'),
    cookieKeys: cookieKeys(secret(env, 'MEM_COOKIE_KEYS', readSecret)),
    jwks: jwks(secret(env, 'MEM_JWKS', readSecret)),
    totpKey: totpKey(secret(env, 'MEM_TOTP_KEY', readSecret)),
    database: loadDatabaseConfig(env, readSecret),
    apns: apnsCredentials(env, readSecret),
  };
};

const isSet = (env: Environment, name: string): boolean => (env[name] ?? '') !== '';

const secret = (env: Environment, name: string, readSecret: ReadSecret): string => {
  const value = env[name];
  if (value !== undefined && value !== '') {
    return value.trim();
  }
  if (isSet(env, `${name}_FILE`)) {
    return readSecret(required(env, `${name}_FILE`));
  }
  throw new ServerConfigError(`${name} or ${name}_FILE must be set`);
};

const apnsCredentials = (env: Environment, readSecret: ReadSecret): ApnsCredentials | undefined => {
  const hasKey = isSet(env, 'MEM_APNS_KEY') || isSet(env, 'MEM_APNS_KEY_FILE');
  const given = [hasKey, isSet(env, 'MEM_APNS_KEY_ID'), isSet(env, 'MEM_APNS_TEAM_ID')];
  if (given.every((isGiven) => !isGiven)) {
    return undefined;
  }
  // Half a configuration would start a server that silently never pushes.
  if (given.some((isGiven) => !isGiven)) {
    throw new ServerConfigError(
      'MEM_APNS_KEY (or MEM_APNS_KEY_FILE), MEM_APNS_KEY_ID and MEM_APNS_TEAM_ID must be set together',
    );
  }
  let key;
  try {
    key = createPrivateKey(secret(env, 'MEM_APNS_KEY', readSecret));
  } catch {
    throw new ServerConfigError('MEM_APNS_KEY must hold the .p8 key from Apple');
  }
  if (key.asymmetricKeyType !== 'ec') {
    throw new ServerConfigError('MEM_APNS_KEY must hold an EC key, as Apple issues');
  }
  return {
    key,
    keyId: required(env, 'MEM_APNS_KEY_ID'),
    teamId: required(env, 'MEM_APNS_TEAM_ID'),
    topic: env.MEM_APNS_TOPIC ?? 'au.id.eftos.myles.mem',
  };
};

// A boolean isn't accepted. Trusting every hop takes the left-most X-Forwarded-For entry, and
// nginx-proxy appends to that header, so the client would choose its own address.
const proxyHops = (value: string): number => {
  if (!/^\d+$/.test(value)) {
    throw new ServerConfigError(
      'MEM_TRUST_PROXY must be the number of proxies in front of the server, such as 1',
    );
  }
  return Number(value);
};

const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new ServerConfigError(`${name} must be set`);
  }
  return value;
};

const publicUrl = (value: string): URL => {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ServerConfigError(`MEM_PUBLIC_URL must use https, not "${value}"`);
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new ServerConfigError(`MEM_PUBLIC_URL must be an origin, not "${value}"`);
  }
  return url;
};

const cookieKeys = (contents: string): Array<string> => {
  const keys = contents
    .split(/[,\n]/)
    .map((key) => key.trim())
    .filter((key) => key !== '');
  if (keys.length === 0 || keys.some((key) => key.length < 32)) {
    throw new ServerConfigError('MEM_COOKIE_KEYS must hold keys of at least 32 characters');
  }
  return keys;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const jwks = (contents: string): JWKS => {
  const parsed: unknown = JSON.parse(contents);
  if (!isRecord(parsed) || !Array.isArray(parsed.keys) || parsed.keys.length === 0) {
    throw new ServerConfigError('MEM_JWKS must hold a JSON Web Key Set with at least one key');
  }
  const keys = parsed.keys.filter(isRecord);
  if (keys.length !== parsed.keys.length || keys.some((key) => typeof key.d !== 'string')) {
    throw new ServerConfigError('MEM_JWKS must hold private keys');
  }
  return { keys };
};

const totpKey = (contents: string): Buffer => {
  const key = Buffer.from(contents, 'base64');
  if (key.length !== TOTP_KEY_BYTES) {
    throw new ServerConfigError('MEM_TOTP_KEY must hold 32 bytes, base64-encoded');
  }
  return key;
};
