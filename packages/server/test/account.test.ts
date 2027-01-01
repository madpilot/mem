import { randomBytes } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApiClient } from './support/api.js';
import { contractViolations } from './support/contract.js';
import type { Browser } from './support/http.js';
import { issueTokens, signInToWeb } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type GrantList = components['schemas']['GrantList'];
type AuditEventPage = components['schemas']['AuditEventPage'];
type PasskeyList = components['schemas']['PasskeyList'];

let database: TestDatabase;
let server: TestServer;
let browser: Browser;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

beforeEach(async () => {
  ({ browser } = await signInToWeb(server));
});

/** Calls the API with the web session, and fails the test if the response breaks the contract. */
const call = async (
  operationId: string,
  method: 'GET' | 'DELETE',
  url: string,
): Promise<LightMyRequestResponse> => {
  const response = await browser.request({
    method,
    url,
    headers: method === 'GET' ? {} : { origin: ORIGIN },
  });
  expect(contractViolations(operationId, response), response.body).toEqual([]);
  return response;
};

/** The grant an access token was issued under. */
const grantOf = async (accessToken: string): Promise<string> =>
  (await server.provider.AccessToken.find(accessToken))?.grantId ?? '';

const listGrants = async (): Promise<GrantList> =>
  (await call('listGrants', 'GET', '/v1/account/grants')).json<GrantList>();

describe('the grants list', () => {
  it('names each app with its scopes', async () => {
    const grantId = await grantOf((await issueTokens(server, 'tasks:read')).accessToken);

    const { items } = await listGrants();

    expect(items.find((grant) => grant.id === grantId)).toMatchObject({
      clientId: 'mem-macos',
      clientName: 'mem for Mac',
      scopes: ['tasks:read'],
    });
    expect(items.map((grant) => grant.clientId)).toContain('mem-web');
  });

  it('says when each grant last had a token', async () => {
    const grantId = await grantOf((await issueTokens(server, 'tasks:read')).accessToken);

    const { items } = await listGrants();

    expect(items.find((grant) => grant.id === grantId)?.lastUsedAt).not.toBeNull();
  });

  it('lists the newest first', async () => {
    const { items } = await listGrants();

    const times = items.map((grant) => grant.createdAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it('isn’t open to an OAuth client, whatever its scopes', async () => {
    const { accessToken } = await issueTokens(server, 'tasks:read tasks:write categories:write');
    const api = new ApiClient(server.app, accessToken);

    const response = await api.call('listGrants', { method: 'GET', url: '/v1/account/grants' });

    expect(response.statusCode).toBe(403);
  });
});

describe('the passkeys list', () => {
  const addPasskey = (name: string, createdAt: Date, lastUsedAt: Date | null) =>
    database.migrator
      .insertInto('passkeys')
      .values({
        userId: server.ownerId,
        credentialId: randomBytes(16),
        publicKey: randomBytes(32),
        signCount: 0,
        name,
        createdAt,
        lastUsedAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

  beforeEach(async () => {
    await database.migrator.deleteFrom('passkeys').execute();
  });

  it('names each passkey with when it was added and last used, newest first', async () => {
    const older = await addPasskey('iPhone', new Date('2026-11-01T00:00:00Z'), null);
    const newer = await addPasskey(
      'MacBook',
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-24T09:00:00Z'),
    );

    const response = await call('listPasskeys', 'GET', '/v1/account/passkeys');

    expect(response.json<PasskeyList>().items).toEqual([
      {
        id: newer.id,
        name: 'MacBook',
        createdAt: '2026-12-01T00:00:00.000Z',
        lastUsedAt: '2026-12-24T09:00:00.000Z',
      },
      { id: older.id, name: 'iPhone', createdAt: '2026-11-01T00:00:00.000Z', lastUsedAt: null },
    ]);
  });

  it('isn’t open to an OAuth client, whatever its scopes', async () => {
    const { accessToken } = await issueTokens(server, 'tasks:read tasks:write categories:write');
    const api = new ApiClient(server.app, accessToken);

    const response = await api.call('listPasskeys', { method: 'GET', url: '/v1/account/passkeys' });

    expect(response.statusCode).toBe(403);
  });
});

describe('revoking a grant', () => {
  let accessToken: string;
  let grantId: string;

  beforeEach(async () => {
    ({ accessToken } = await issueTokens(server, 'tasks:read'));
    grantId = await grantOf(accessToken);
  });

  it('stops its access token working', async () => {
    const response = await call('revokeGrant', 'DELETE', `/v1/account/grants/${grantId}`);
    const api = new ApiClient(server.app, accessToken);

    expect(response.statusCode).toBe(204);
    expect(
      (await api.call('listCategories', { method: 'GET', url: '/v1/categories' })).statusCode,
    ).toBe(401);
  });

  it('takes it off the list', async () => {
    await call('revokeGrant', 'DELETE', `/v1/account/grants/${grantId}`);

    const { items } = await listGrants();

    expect(items.map((grant) => grant.id)).not.toContain(grantId);
  });

  it('removes the push devices it registered', async () => {
    const api = new ApiClient(server.app, accessToken);
    await api.call('registerDevice', {
      method: 'POST',
      url: '/v1/devices',
      body: { platform: 'ios', apnsToken: 'a'.repeat(64), apnsEnvironment: 'sandbox' },
    });

    await call('revokeGrant', 'DELETE', `/v1/account/grants/${grantId}`);

    const devices = await database.migrator
      .selectFrom('pushDevices')
      .where('grantId', '=', grantId)
      .selectAll()
      .execute();
    expect(devices).toEqual([]);
  });

  it('records the revocation in the audit log', async () => {
    await call('revokeGrant', 'DELETE', `/v1/account/grants/${grantId}`);

    const { items } = (
      await call('listAuditEvents', 'GET', '/v1/account/audit')
    ).json<AuditEventPage>();

    expect(items[0]).toMatchObject({
      type: 'grant.revoked',
      clientId: 'mem-macos',
      details: { grantId },
    });
  });

  it('answers 404 for a grant that doesn’t exist', async () => {
    const response = await call('revokeGrant', 'DELETE', '/v1/account/grants/no-such-grant');

    expect(response.statusCode).toBe(404);
  });

  it('refuses a revocation from another site', async () => {
    const response = await browser.request({
      method: 'DELETE',
      url: `/v1/account/grants/${grantId}`,
      headers: { origin: 'https://evil.example' },
    });

    expect(response.statusCode).toBe(403);
  });
});

describe('the audit log', () => {
  it('lists the newest events first', async () => {
    const { items } = (
      await call('listAuditEvents', 'GET', '/v1/account/audit')
    ).json<AuditEventPage>();

    const times = items.map((event) => event.createdAt);
    expect(times).toEqual([...times].sort().reverse());
    expect(items.map((event) => event.type)).toContain('login.succeeded');
  });

  it('shows failed sign-ins by someone who never got in', async () => {
    await database.migrator
      .insertInto('auditEvents')
      .values({ type: 'login.failed', userId: null, clientId: null, ip: null, userAgent: null })
      .execute();

    const { items } = (
      await call('listAuditEvents', 'GET', '/v1/account/audit')
    ).json<AuditEventPage>();

    expect(items.map((event) => event.type)).toContain('login.failed');
  });

  it('pages through every event once, even those stamped in the same millisecond', async () => {
    await database.migrator
      .insertInto('auditEvents')
      .values(
        [1, 2, 3, 4, 5].map((n) => ({
          type: 'test.event',
          userId: server.ownerId,
          clientId: null,
          ip: null,
          userAgent: null,
          // Microseconds apart, all inside one millisecond.
          createdAt: sql<Date>`${`2026-06-01T00:00:00.12300${String(n)}Z`}::timestamptz`,
        })),
      )
      .execute();

    const seen: Array<string> = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${cursor}`;
      const page: AuditEventPage = (
        await call('listAuditEvents', 'GET', `/v1/account/audit?limit=2${query}`)
      ).json<AuditEventPage>();
      seen.push(...page.items.map((event) => event.id));
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(new Set(seen).size).toBe(seen.length);
    const total = await database.migrator
      .selectFrom('auditEvents')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where((eb) => eb.or([eb('userId', '=', server.ownerId), eb('userId', 'is', null)]))
      .executeTakeFirstOrThrow();
    expect(seen.length).toBe(Number(total.count));
  });
});
