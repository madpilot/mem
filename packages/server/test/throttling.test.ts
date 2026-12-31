import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RateLimits } from '../src/app.js';
import { AuditEventType } from '../src/auth/audit.js';
import { Browser, location, pkce, randomIp } from './support/http.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, OWNER_PASSWORD, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';
import { enrolmentOptions, FakeAuthenticator } from './support/webauthn.js';

const LIMITS: RateLimits = {
  authRequestsPerMinute: 20,
  failuresBeforeLockout: 3,
  firstLockoutSeconds: 300,
  maxLockoutSeconds: 3600,
};

let database: TestDatabase;
let server: TestServer;
const authenticator = new FakeAuthenticator(ORIGIN, 'localhost');

const browser = (ip?: string) => new Browser(server.app, ORIGIN, ip);

const startAuthorization = async (session: Browser): Promise<string> => {
  const params = new URLSearchParams({
    client_id: 'mem-desktop',
    response_type: 'code',
    redirect_uri: 'http://127.0.0.1:5555/oauth/callback',
    scope: 'tasks:read',
    code_challenge: pkce().challenge,
    code_challenge_method: 'S256',
  });
  return location(await session.get(`/oauth/auth?${params.toString()}`));
};

const passwordSignIn = async (session: Browser, password = OWNER_PASSWORD) => {
  const interaction = await startAuthorization(session);
  // A wrong password fails without spending a TOTP window, which would move the clock.
  const code = password === OWNER_PASSWORD ? server.nextTotpCode() : '000000';
  return session.postForm(`${interaction}/login`, { password, code });
};

const passkeySignIn = async (session: Browser, passkey = authenticator) => {
  const interaction = await startAuthorization(session);
  const options = (
    await session.postJson(`${interaction}/passkey/options`, {})
  ).json<PublicKeyCredentialRequestOptionsJSON>();
  return session.postJson(`${interaction}/passkey/verify`, passkey.assert(options));
};

const failures = async (): Promise<number> => {
  const rows = await database.app
    .selectFrom('auditEvents')
    .select('id')
    .where('type', '=', AuditEventType.LoginFailed)
    .execute();
  return rows.length;
};

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database, LIMITS);

  const session = browser();
  const interaction = await startAuthorization(session);
  const enrolment = await session.postForm(`${interaction}/login`, {
    password: OWNER_PASSWORD,
    code: server.nextTotpCode(),
  });
  await session.postJson(`${interaction}/passkey/register`, {
    name: 'Laptop',
    credential: authenticator.register(enrolmentOptions(enrolment.body)),
  });
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

// The runtime role can't delete audit events, so tests start afresh as the migration role.
beforeEach(async () => {
  await database.migrator.deleteFrom('auditEvents').execute();
});

describe('password sign-in after repeated failures from different addresses', () => {
  beforeEach(async () => {
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await passwordSignIn(browser(), 'wrong password');
    }
  });

  it('locks the account, even for the right password', async () => {
    const response = await passwordSignIn(browser());

    expect(response.statusCode).toBe(429);
  });

  it('says how long the lockout lasts', async () => {
    const response = await passwordSignIn(browser(), 'wrong password');

    expect(response.headers['retry-after']).toBe('300');
    expect(response.body).toContain('Too many failed sign-ins. Try again in 5 minutes.');
  });

  it("doesn't count an attempt made while locked", async () => {
    await passwordSignIn(browser(), 'wrong password');

    expect(await failures()).toBe(LIMITS.failuresBeforeLockout);
  });

  it('still allows passkey sign-in', async () => {
    const response = await passkeySignIn(browser());

    expect(response.statusCode).toBe(200);
  });

  describe('once the lockout has passed', () => {
    beforeEach(() => {
      server.clock.advance(LIMITS.firstLockoutSeconds);
    });

    it('allows the right password', async () => {
      const response = await passwordSignIn(browser());

      expect(response.statusCode).toBe(303);
    });

    it('doubles the lockout after the next failure', async () => {
      await passwordSignIn(browser(), 'wrong password');

      const response = await passwordSignIn(browser(), 'wrong password');

      expect(response.headers['retry-after']).toBe('600');
    });

    it('starts counting again after a successful sign-in', async () => {
      await passwordSignIn(browser());
      await passwordSignIn(browser(), 'wrong password');

      const response = await passwordSignIn(browser());

      expect(response.statusCode).toBe(303);
    });
  });
});

describe('sign-in after repeated failures from one address', () => {
  let ip: string;

  beforeEach(async () => {
    ip = randomIp();
    const stranger = new FakeAuthenticator(ORIGIN, 'localhost');
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await passkeySignIn(browser(ip), stranger);
    }
  });

  it('locks password sign-in from that address', async () => {
    const response = await passwordSignIn(browser(ip));

    expect(response.statusCode).toBe(429);
  });

  it('locks passkey sign-in from that address', async () => {
    const response = await passkeySignIn(browser(ip));

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      error: 'Too many failed sign-ins. Try again in 5 minutes.',
    });
  });

  it('leaves other addresses alone', async () => {
    const response = await passwordSignIn(browser());

    expect(response.statusCode).toBe(303);
  });
});

describe('requests to the OAuth and sign-in endpoints', () => {
  const flood = async (session: Browser, url: string, count: number) => {
    const statuses: Array<number> = [];
    for (let request = 0; request < count; request += 1) {
      statuses.push((await session.get(url)).statusCode);
    }
    return statuses;
  };

  it('refuses an address once it passes the limit', async () => {
    const session = browser();
    await flood(session, '/oauth/jwks', LIMITS.authRequestsPerMinute);

    const response = await session.get('/oauth/jwks');

    expect(response.statusCode).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each address on its own', async () => {
    await flood(browser(), '/oauth/jwks', LIMITS.authRequestsPerMinute + 1);

    const response = await browser().get('/oauth/jwks');

    expect(response.statusCode).toBe(200);
  });

  it('allows the address again in the next minute', async () => {
    const session = browser();
    await flood(session, '/oauth/jwks', LIMITS.authRequestsPerMinute + 1);
    server.clock.advance(60);

    const response = await session.get('/oauth/jwks');

    expect(response.statusCode).toBe(200);
  });

  it('leaves other endpoints alone', async () => {
    const statuses = await flood(browser(), '/healthz', LIMITS.authRequestsPerMinute + 1);

    expect(statuses.every((status) => status === 200)).toBe(true);
  });
});
