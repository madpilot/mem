import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { JWK } from 'oidc-provider';
import { buildApp, DEFAULT_RATE_LIMITS } from '../../src/app.js';
import type { App, RateLimits } from '../../src/app.js';
import { bootstrapOwner } from '../../src/auth/owner.js';
import { generateTotpSecret, totpFor } from '../../src/auth/totp.js';
import type { ServerConfig } from '../../src/config.js';
import { TlsMode } from '../../src/db/config.js';
import { connectionConfig } from '../../src/db/connect.js';
import { PostgresChangeListener } from '../../src/sync/change-listener.js';
import { DEFAULT_STREAM_OPTIONS } from '../../src/sync/stream.js';
import type { StreamOptions } from '../../src/sync/stream.js';
import type { TestDatabase } from './postgres.js';

export const ORIGIN = 'http://localhost:3000';
export const OWNER_PASSWORD = 'correct horse battery staple';

/** A clock tests move forward, so each sign-in uses a fresh TOTP window. */
export class FakeClock {
  private current = new Date();

  now = (): Date => this.current;

  set(instant: Date): void {
    this.current = instant;
  }

  advance(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

export type TestServer = App & {
  clock: FakeClock;
  ownerId: string;
  recoveryCodes: Array<string>;
  config: ServerConfig;
  /** The current authenticator code. Moves the clock on first, so it's never a replay. */
  nextTotpCode: () => string;
};

const signingKey = (): JWK => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { ...privateKey.export({ format: 'jwk' }), kid: 'test', use: 'sig', alg: 'RS256' };
};

export const startServer = async (
  database: TestDatabase,
  limits: RateLimits = DEFAULT_RATE_LIMITS,
  stream: StreamOptions = DEFAULT_STREAM_OPTIONS,
  webRoot?: string,
): Promise<TestServer> => {
  const config: ServerConfig = {
    publicUrl: new URL(ORIGIN),
    host: '127.0.0.1',
    port: 3000,
    trustProxy: 0,
    cookieKeys: [randomBytes(32).toString('hex')],
    jwks: { keys: [signingKey()] },
    totpKey: randomBytes(32),
    apns: undefined,
    database: {
      host: 'unused',
      port: 5432,
      database: 'mem',
      user: 'mem_app',
      password: 'unused',
      tls: { mode: TlsMode.Disable },
    },
  };

  const totpSecret = generateTotpSecret();
  const owner = await bootstrapOwner(database.app, config.totpKey, {
    displayName: 'Owner',
    password: OWNER_PASSWORD,
    totpSecret,
  });

  const clock = new FakeClock();
  // Tests cut the listener's connection on purpose. One that drops by accident shows up as a
  // missing stream message instead.
  const changes = new PostgresChangeListener(connectionConfig(database.appConfig), () => undefined);
  await changes.start();
  const app = await buildApp({
    db: database.app,
    config,
    changes,
    stream,
    clock: clock.now,
    limits,
    webRoot,
  });
  app.app.addHook('onClose', async () => {
    await changes.stop();
  });
  const totp = totpFor(totpSecret, 'Owner');

  return {
    ...app,
    clock,
    config,
    ownerId: owner.userId,
    recoveryCodes: owner.recoveryCodes,
    nextTotpCode: () => {
      clock.advance(30);
      return totp.generate({ timestamp: clock.now().getTime() });
    },
  };
};
