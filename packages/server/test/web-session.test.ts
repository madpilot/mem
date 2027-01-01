import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser } from './support/http.js';
import { signInToWeb } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

let database: TestDatabase;
let server: TestServer;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

const sessionCookie = (setCookie: string | Array<string> | undefined): string | undefined =>
  (typeof setCookie === 'string' ? [setCookie] : (setCookie ?? [])).find((cookie) =>
    cookie.startsWith('__Host-mem_session='),
  );

const readCategories = (browser: Browser) =>
  browser.request({ method: 'GET', url: '/v1/categories' });

const createCategory = (browser: Browser, origin: string | undefined) =>
  browser.request({
    method: 'POST',
    url: '/v1/categories',
    headers: {
      'content-type': 'application/json',
      ...(origin === undefined ? {} : { origin }),
    },
    payload: JSON.stringify({ name: `Web ${crypto.randomUUID().slice(0, 8)}` }),
  });

describe('signing in on the web', () => {
  it('sends the browser back to where it was going', async () => {
    const { landedOn } = await signInToWeb(server, '/upcoming');

    expect(landedOn).toBe('/upcoming');
  });

  it('never sends the browser to another site', async () => {
    const { landedOn } = await signInToWeb(server, '//evil.example/steal');

    expect(landedOn).toBe('/');
  });

  it('sets a session cookie that scripts and other sites can’t use', async () => {
    const { sessionCookie } = await signInToWeb(server);

    expect(sessionCookie).toMatch(
      /^__Host-mem_session=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict/,
    );
  });

  it('refuses a callback whose state doesn’t match the one it sent', async () => {
    const browser = new Browser(server.app, ORIGIN);
    await browser.get('/auth/web/login');

    const response = await browser.get('/auth/web/callback?code=anything&state=forged');

    expect(response.statusCode).toBe(400);
    expect(sessionCookie(response.headers['set-cookie'])).toBeUndefined();
  });

  it('refuses a callback with no sign-in started', async () => {
    const browser = new Browser(server.app, ORIGIN);

    const response = await browser.get('/auth/web/callback?code=anything&state=anything');

    expect(response.statusCode).toBe(400);
  });

  it('keeps the tokens out of the database in plain text', async () => {
    await signInToWeb(server);

    const rows = await database.migrator.selectFrom('webSessions').selectAll().execute();

    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.tokensEncrypted.toString('utf8')).not.toContain('accessToken');
    }
  });
});

describe('with a session', () => {
  let browser: Browser;

  beforeEach(async () => {
    ({ browser } = await signInToWeb(server));
  });

  it('reads the API with the cookie alone', async () => {
    const response = await readCategories(browser);

    expect(response.statusCode).toBe(200);
  });

  it('writes when the request comes from the app', async () => {
    const response = await createCategory(browser, ORIGIN);

    expect(response.statusCode).toBe(201);
  });

  it('refuses a write from another site', async () => {
    const response = await createCategory(browser, 'https://evil.example');

    expect(response.statusCode).toBe(403);
  });

  it('refuses a write that doesn’t say where it came from', async () => {
    const response = await createCategory(browser, undefined);

    expect(response.statusCode).toBe(403);
  });

  describe('once the access token has expired', () => {
    beforeEach(() => {
      server.clock.advance(20 * MINUTE);
    });

    it('refreshes it and carries on', async () => {
      const response = await readCategories(browser);

      expect(response.statusCode).toBe(200);
    });

    it('refreshes only once for requests that arrive together', async () => {
      const responses = await Promise.all([1, 2, 3].map(() => readCategories(browser)));
      // A second refresh would present a spent refresh token and revoke the grant, so a later
      // request would fail.
      server.clock.advance(20 * MINUTE);
      const later = await readCategories(browser);

      expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200]);
      expect(later.statusCode).toBe(200);
    });
  });

  describe('after two weeks unused', () => {
    beforeEach(() => {
      server.clock.advance(15 * DAY);
    });

    it('is signed out', async () => {
      const response = await readCategories(browser);

      expect(response.statusCode).toBe(401);
    });
  });

  describe('signing out', () => {
    it('forgets the session, even for a copy of its cookie', async () => {
      const copy = new Browser(server.app, ORIGIN);
      copy.jar.store(`__Host-mem_session=${sessionValue(browser)}`);

      const response = await browser.request({
        method: 'POST',
        url: '/auth/web/logout',
        headers: { origin: ORIGIN },
      });

      expect(response.statusCode).toBe(204);
      expect(sessionCookie(response.headers['set-cookie'])).toContain('Max-Age=0');
      expect((await readCategories(copy)).statusCode).toBe(401);
    });

    it('refuses a sign-out from another site', async () => {
      const response = await browser.request({
        method: 'POST',
        url: '/auth/web/logout',
        headers: { origin: 'https://evil.example' },
      });

      expect(response.statusCode).toBe(403);
      expect((await readCategories(browser)).statusCode).toBe(200);
    });
  });
});

const sessionValue = (browser: Browser): string =>
  /__Host-mem_session=([^;]+)/.exec(browser.jar.header())?.[1] ?? '';
