import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RateLimits } from '../src/app.js';
import { AuditEventType } from '../src/auth/audit.js';
import { ApiClient } from './support/api.js';
import { Browser, location, pkce, randomIp } from './support/http.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, OWNER_PASSWORD, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';
import { enrolmentOptions, FakeAuthenticator } from './support/webauthn.js';

const LIMITS: RateLimits = {
  authRequestsPerMinute: 20,
  apiRequestsPerMinutePerGrant: 5,
  apiAuthFailuresPerMinute: 4,
  failuresBeforeLockout: 3,
  firstLockoutSeconds: 300,
  maxLockoutSeconds: 3600,
};

let database: TestDatabase;
let server: TestServer;
const authenticator = new FakeAuthenticator(ORIGIN, 'localhost');

const browser = (ip?: string, headers?: Record<string, string>) =>
  new Browser(server.app, ORIGIN, ip, headers);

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

// The right password with a wrong code: a failure only someone who knows the password can cause.
const wrongCodeSignIn = async (session: Browser) => {
  const interaction = await startAuthorization(session);
  return session.postForm(`${interaction}/login`, { password: OWNER_PASSWORD, code: '000000' });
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

describe('password sign-in after repeated wrong codes from different addresses', () => {
  beforeEach(async () => {
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await wrongCodeSignIn(browser());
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
      await wrongCodeSignIn(browser());

      const response = await wrongCodeSignIn(browser());

      expect(response.headers['retry-after']).toBe('600');
    });

    it('starts counting again after a successful sign-in', async () => {
      await passwordSignIn(browser());
      await wrongCodeSignIn(browser());

      const response = await passwordSignIn(browser());

      expect(response.statusCode).toBe(303);
    });
  });
});

describe('password sign-in after repeated wrong passwords from different addresses', () => {
  beforeEach(async () => {
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout + 2; attempt += 1) {
      await passwordSignIn(browser(), 'wrong password');
    }
  });

  it('leaves the account open, so nobody can lock the owner out without the password', async () => {
    const response = await passwordSignIn(browser());

    expect(response.statusCode).toBe(303);
  });
});

describe('wrong codes sent all at once', () => {
  it('records no more failures than the lockout allows', async () => {
    const sessions = Array.from({ length: LIMITS.failuresBeforeLockout + 3 }, () => browser());
    const interactions = await Promise.all(sessions.map((session) => startAuthorization(session)));

    const responses = await Promise.all(
      sessions.map((session, index) =>
        session.postForm(`${interactions[index] ?? ''}/login`, {
          password: OWNER_PASSWORD,
          code: '000000',
        }),
      ),
    );

    expect(await failures()).toBe(LIMITS.failuresBeforeLockout);
    expect(responses.filter((response) => response.statusCode === 429)).toHaveLength(3);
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

describe('sign-in after repeated failures from one IPv6 network', () => {
  beforeEach(async () => {
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await passwordSignIn(browser(`2001:db8:7:8::${String(attempt + 1)}`), 'wrong password');
    }
  });

  it('locks every address in its /64', async () => {
    const response = await passwordSignIn(browser('2001:db8:7:8:ffff::1'));

    expect(response.statusCode).toBe(429);
  });

  it('leaves the next /64 alone', async () => {
    const response = await passwordSignIn(browser('2001:db8:7:9::1'));

    expect(response.statusCode).toBe(303);
  });
});

describe('sign-in after repeated failures from an IPv4-mapped address', () => {
  it('locks the same address over plain IPv4', async () => {
    const ip = randomIp();
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await passwordSignIn(browser(`::ffff:${ip}`), 'wrong password');
    }

    const response = await passwordSignIn(browser(ip));

    expect(response.statusCode).toBe(429);
  });
});

describe('sign-in with a forged X-Forwarded-For header', () => {
  it('counts the real address, not the forged one', async () => {
    const ip = randomIp();
    for (let attempt = 0; attempt < LIMITS.failuresBeforeLockout; attempt += 1) {
      await passwordSignIn(browser(ip, { 'x-forwarded-for': randomIp() }), 'wrong password');
    }

    const response = await passwordSignIn(browser(ip, { 'x-forwarded-for': randomIp() }));

    expect(response.statusCode).toBe(429);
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

  it('counts a percent-encoded sign-in path', async () => {
    const session = browser();
    await flood(session, '/%69nteraction/unknown', LIMITS.authRequestsPerMinute);

    const response = await session.get('/%69nteraction/unknown');

    expect(response.statusCode).toBe(429);
  });

  it('counts every address in an IPv6 /64 together', async () => {
    await flood(browser('2001:db8:5:6::1'), '/oauth/jwks', LIMITS.authRequestsPerMinute);

    const response = await browser('2001:db8:5:6::2').get('/oauth/jwks');

    expect(response.statusCode).toBe(429);
  });

  it('leaves other endpoints alone', async () => {
    const statuses = await flood(browser(), '/healthz', LIMITS.authRequestsPerMinute + 1);

    expect(statuses.every((status) => status === 200)).toBe(true);
  });
});

describe('API requests', () => {
  const listCategories = (client: ApiClient) =>
    client.call('listCategories', { method: 'GET', url: '/v1/categories' });

  const flood = async (client: ApiClient) => {
    for (let request = 0; request < LIMITS.apiRequestsPerMinutePerGrant; request += 1) {
      await listCategories(client);
    }
  };

  it('refuses a grant once it passes the limit', async () => {
    const client = new ApiClient(server.app, (await issueTokens(server, 'tasks:read')).accessToken);
    await flood(client);

    const response = await listCategories(client);

    expect(response.statusCode).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each grant on its own', async () => {
    const busy = new ApiClient(server.app, (await issueTokens(server, 'tasks:read')).accessToken);
    const quiet = new ApiClient(server.app, (await issueTokens(server, 'tasks:read')).accessToken);
    await flood(busy);

    const response = await listCategories(quiet);

    expect(response.statusCode).toBe(200);
  });
});

describe('API requests that fail authentication', () => {
  const listCategories = (client: ApiClient) =>
    client.call('listCategories', { method: 'GET', url: '/v1/categories' });

  let ip: string;

  beforeEach(async () => {
    ip = randomIp();
    for (let request = 0; request < LIMITS.apiAuthFailuresPerMinute; request += 1) {
      await listCategories(new ApiClient(server.app, 'not-a-token', ip));
    }
  });

  it('refuses the address once it passes the limit, even with a valid token', async () => {
    const token = (await issueTokens(server, 'tasks:read')).accessToken;

    const response = await listCategories(new ApiClient(server.app, token, ip));

    expect(response.statusCode).toBe(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('leaves other addresses alone', async () => {
    const response = await listCategories(new ApiClient(server.app, 'not-a-token'));

    expect(response.statusCode).toBe(401);
  });

  it('allows the address again in the next minute', async () => {
    server.clock.advance(60);
    const token = (await issueTokens(server, 'tasks:read')).accessToken;

    const response = await listCategories(new ApiClient(server.app, token, ip));

    expect(response.statusCode).toBe(200);
  });
});
