import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditEventType } from '../src/auth/audit.js';
import { bootstrapOwner, OwnerBootstrapError } from '../src/auth/owner.js';
import { Browser, formValue, location, pkce } from './support/http.js';
import type { Pkce } from './support/http.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, OWNER_PASSWORD, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

const REDIRECT = 'au.id.eftos.myles.mem:/oauth/callback';

type NativeClient = {
  id: string;
  redirectUri: string;
};

const MAC: NativeClient = { id: 'mem-macos', redirectUri: REDIRECT };
const IOS: NativeClient = { id: 'mem-ios', redirectUri: 'au.id.eftos.myles.mem:/oauth/callback' };
const WATCH: NativeClient = {
  id: 'mem-watchos',
  redirectUri: 'au.id.eftos.myles.mem:/oauth/callback',
};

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

const browser = () => new Browser(server.app, ORIGIN);

const auditCount = async (type: AuditEventType): Promise<number> => {
  const rows = await database.app
    .selectFrom('auditEvents')
    .select('id')
    .where('type', '=', type)
    .execute();
  return rows.length;
};

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
};

const tokens = async (form: Record<string, string>) => {
  // Native clients send no Origin. oidc-provider refuses browser origins at the token endpoint.
  const response = await browser().postForm('/oauth/token', form, null);
  return { status: response.statusCode, body: response.json<TokenResponse & { error?: string }>() };
};

const authorizationUrl = (
  challenge: Pkce | undefined,
  scope = 'tasks:read tasks:write',
  client = MAC,
) => {
  const params = new URLSearchParams({
    client_id: client.id,
    response_type: 'code',
    redirect_uri: client.redirectUri,
    scope,
    state: 'state-123',
  });
  if (challenge !== undefined) {
    params.set('code_challenge', challenge.challenge);
    params.set('code_challenge_method', 'S256');
  }
  return `/oauth/auth?${params.toString()}`;
};

/**
 * Signs in with a password on the interaction page and declines the passkey offer, returning the
 * interaction's resume URL.
 */
const signIn = async (session: Browser, interaction: string, code = server.nextTotpCode()) => {
  await session.postForm(`${interaction}/login`, { password: OWNER_PASSWORD, code });
  return location(await session.postForm(`${interaction}/passkey/skip`, {}));
};

/** Runs the whole authorization code flow and returns the code sent to the redirect URI. */
const authorize = async (challenge: Pkce, scope?: string, client = MAC): Promise<URL> => {
  const session = browser();
  const interaction = location(await session.get(authorizationUrl(challenge, scope, client)));
  const resumeAfterLogin = await signIn(session, interaction);
  const consent = location(await session.get(resumeAfterLogin));
  const resumeAfterConsent = location(await session.postForm(`${consent}/confirm`, {}));
  return new URL(location(await session.get(resumeAfterConsent)));
};

const exchange = async (challenge: Pkce, scope?: string, client = MAC) => {
  const callback = await authorize(challenge, scope, client);
  return tokens({
    grant_type: 'authorization_code',
    code: callback.searchParams.get('code') ?? '',
    redirect_uri: client.redirectUri,
    client_id: client.id,
    code_verifier: challenge.verifier,
  });
};

describe('metadata', () => {
  it('publishes authorization server metadata at the RFC 8414 location', async () => {
    const response = await browser().get('/.well-known/oauth-authorization-server');

    expect(response.json()).toMatchObject({
      issuer: ORIGIN,
      code_challenge_methods_supported: ['S256'],
      device_authorization_endpoint: `${ORIGIN}/oauth/device/auth`,
      registration_endpoint: `${ORIGIN}/oauth/reg`,
    });
  });

  it('publishes the same metadata at the OpenID Connect location', async () => {
    const response = await browser().get('/.well-known/openid-configuration');

    expect(response.json()).toMatchObject({ issuer: ORIGIN });
  });

  it('publishes protected resource metadata for the API', async () => {
    const response = await browser().get('/.well-known/oauth-protected-resource/v1');

    expect(response.json()).toEqual({
      resource: `${ORIGIN}/v1`,
      authorization_servers: [ORIGIN],
      scopes_supported: ['tasks:read', 'tasks:write', 'categories:write'],
      bearer_methods_supported: ['header'],
      resource_name: 'mem API',
    });
  });

  it('sends security headers on OAuth responses', async () => {
    const response = await browser().get('/.well-known/openid-configuration');

    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('the authorization code flow', () => {
  describe('with PKCE', () => {
    let result: Awaited<ReturnType<typeof exchange>>;

    beforeAll(async () => {
      result = await exchange(pkce());
    });

    it('issues an access token that expires in 15 minutes', () => {
      expect(result.status).toBe(200);
      expect(result.body.expires_in).toBe(900);
    });

    it('issues an opaque access token rather than a JWT', () => {
      expect(result.body.access_token.split('.')).toHaveLength(1);
    });

    it('issues a refresh token', () => {
      expect(result.body.refresh_token).toEqual(expect.any(String));
    });

    it('grants the requested API scopes', () => {
      expect(result.body.scope.split(' ')).toEqual(
        expect.arrayContaining(['tasks:read', 'tasks:write']),
      );
    });
  });

  describe('for the iOS app', () => {
    it("redirects to the app's private-use scheme and issues tokens", async () => {
      const challenge = pkce();
      const callback = await authorize(challenge, 'tasks:read tasks:write categories:write', IOS);

      expect(`${callback.protocol}${callback.pathname}`).toBe(IOS.redirectUri);
      const result = await exchange(challenge, 'tasks:read tasks:write categories:write', IOS);
      expect(result.status).toBe(200);
      expect(result.body.refresh_token).toEqual(expect.any(String));
    });
  });

  describe('for the Watch, signed in by the phone', () => {
    it('issues the Watch its own refresh token', async () => {
      const challenge = pkce();
      const callback = await authorize(challenge, 'tasks:read tasks:write categories:write', WATCH);

      expect(`${callback.protocol}${callback.pathname}`).toBe(WATCH.redirectUri);
      const result = await exchange(challenge, 'tasks:read tasks:write categories:write', WATCH);
      expect(result.status).toBe(200);
      expect(result.body.refresh_token).toEqual(expect.any(String));
    });
  });

  describe('without PKCE', () => {
    it('sends the client an invalid_request error', async () => {
      const response = await browser().get(authorizationUrl(undefined));

      expect(new URL(location(response)).searchParams.get('error')).toBe('invalid_request');
    });
  });

  describe('when a code is exchanged with the wrong verifier', () => {
    it('refuses it', async () => {
      const challenge = pkce();
      const callback = await authorize(challenge);

      const result = await tokens({
        grant_type: 'authorization_code',
        code: callback.searchParams.get('code') ?? '',
        redirect_uri: REDIRECT,
        client_id: 'mem-macos',
        code_verifier: pkce().verifier,
      });

      expect(result.body.error).toBe('invalid_grant');
    });
  });
});

describe('the consent page', () => {
  it('lists what the client is asking to do', async () => {
    const session = browser();
    const interaction = location(
      await session.get(authorizationUrl(pkce(), 'tasks:read categories:write')),
    );
    const consent = location(await session.get(await signIn(session, interaction)));

    const page = (await session.get(consent)).body;

    expect(page).toContain('mem for Mac');
    expect(page).toContain('Read your tasks, categories, places and focus profiles');
    expect(page).toContain('Create, rename, move and delete categories and focus profiles');
    expect(page).not.toContain('Create, change, complete and delete tasks');
  });
});

describe('signing in', () => {
  let session: Browser;
  let interaction: string;

  beforeEach(async () => {
    session = browser();
    interaction = location(await session.get(authorizationUrl(pkce())));
  });

  const attempt = (password: string, code: string, origin?: string) =>
    session.postForm(`${interaction}/login`, { password, code }, origin);

  it('shows the sign-in form', async () => {
    const page = await session.get(interaction);

    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('name="password"');
  });

  describe('with the wrong password', () => {
    it('refuses, without saying which factor was wrong', async () => {
      const response = await attempt('wrong password', server.nextTotpCode());

      expect(response.statusCode).toBe(401);
      expect(response.body).toContain('The password or code is incorrect.');
    });

    it('records the failure in the audit log', async () => {
      const before = await auditCount(AuditEventType.LoginFailed);

      await attempt('wrong password', server.nextTotpCode());

      expect(await auditCount(AuditEventType.LoginFailed)).toBe(before + 1);
    });

    it('leaves the code unspent, so a guessed password cannot burn it', async () => {
      const code = server.nextTotpCode();
      await attempt('wrong password', code);

      const response = await attempt(OWNER_PASSWORD, code);

      expect(response.statusCode).toBe(200);
    });

    it('leaves a recovery code unspent', async () => {
      const [, recoveryCode = ''] = server.recoveryCodes;
      await attempt('wrong password', recoveryCode);

      const response = await attempt(OWNER_PASSWORD, recoveryCode);

      expect(response.statusCode).toBe(200);
    });
  });

  describe('with the wrong code', () => {
    it('refuses', async () => {
      const response = await attempt(OWNER_PASSWORD, '000000');

      expect(response.statusCode).toBe(401);
    });
  });

  describe('with a code that was already used', () => {
    it('refuses the replay', async () => {
      const code = server.nextTotpCode();
      await attempt(OWNER_PASSWORD, code);

      const replaySession = browser();
      const replayInteraction = location(await replaySession.get(authorizationUrl(pkce())));
      const response = await replaySession.postForm(`${replayInteraction}/login`, {
        password: OWNER_PASSWORD,
        code,
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe('with a recovery code', () => {
    it('signs in once, and refuses the same code again', async () => {
      const [recoveryCode = ''] = server.recoveryCodes;

      const first = await attempt(OWNER_PASSWORD, recoveryCode);
      const secondSession = browser();
      const secondInteraction = location(await secondSession.get(authorizationUrl(pkce())));
      const second = await secondSession.postForm(`${secondInteraction}/login`, {
        password: OWNER_PASSWORD,
        code: recoveryCode,
      });

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(401);
    });
  });

  describe('when the form is posted from another site', () => {
    it('refuses it', async () => {
      const response = await attempt(OWNER_PASSWORD, server.nextTotpCode(), 'https://evil.example');

      expect(response.statusCode).toBe(403);
    });
  });

  describe('when the form is posted from another site to a percent-encoded path', () => {
    it('still refuses it', async () => {
      const encoded = interaction.replace('/interaction/', '/%69nteraction/');

      const response = await session.postForm(
        `${encoded}/login`,
        { password: OWNER_PASSWORD, code: server.nextTotpCode() },
        'https://evil.example',
      );

      expect(response.statusCode).toBe(403);
    });
  });
});

describe('refresh tokens', () => {
  let first: TokenResponse;

  beforeEach(async () => {
    first = (await exchange(pkce())).body;
  });

  const refresh = (refreshToken: string) =>
    tokens({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'mem-macos' });

  it('rotates on every use', async () => {
    const second = await refresh(first.refresh_token);

    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(first.refresh_token);
  });

  describe('when a spent refresh token is used again', () => {
    it('refuses it and revokes the whole grant', async () => {
      const second = await refresh(first.refresh_token);

      const replay = await refresh(first.refresh_token);
      const afterReplay = await refresh(second.body.refresh_token);

      expect(replay.body.error).toBe('invalid_grant');
      expect(afterReplay.body.error).toBe('invalid_grant');
    });
  });
});

describe('the device authorization flow', () => {
  it('signs in the CLI from a browser', async () => {
    const device = await browser().postForm(
      '/oauth/device/auth',
      { client_id: 'mem-cli', scope: 'tasks:read tasks:write' },
      null,
    );
    const { device_code: deviceCode, user_code: userCode } = device.json<{
      device_code: string;
      user_code: string;
    }>();

    const session = browser();
    const entry = await session.get('/oauth/device');
    const confirm = await session.postForm('/oauth/device', {
      xsrf: formValue(entry.body, 'xsrf'),
      user_code: userCode,
    });
    const confirmed = await session.postForm('/oauth/device', {
      xsrf: formValue(confirm.body, 'xsrf'),
      user_code: userCode,
      confirm: 'yes',
    });
    const interaction = location(confirmed);
    const consent = location(await session.get(await signIn(session, interaction)));
    const success = await session.get(location(await session.postForm(`${consent}/confirm`, {})));

    const result = await tokens({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: 'mem-cli',
    });

    expect(success.body).toContain('mem CLI is signed in');
    expect(result.status).toBe(200);
    expect(result.body.refresh_token).toEqual(expect.any(String));
  });
});

describe('dynamic client registration', () => {
  const THIRD_PARTY_REDIRECT = 'https://client.example/callback';

  const register = (metadata: Record<string, unknown>) =>
    browser().request({
      method: 'POST',
      url: '/oauth/reg',
      headers: { 'content-type': 'application/json' },
      payload: {
        client_name: 'An MCP client',
        redirect_uris: [THIRD_PARTY_REDIRECT],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        ...metadata,
      },
    });

  it('registers a public client', async () => {
    const response = await register({});

    expect(response.statusCode).toBe(201);
    expect(response.json<{ client_id: unknown }>().client_id).toEqual(expect.any(String));
  });

  it.each([
    [
      'the device grant',
      { grant_types: ['urn:ietf:params:oauth:grant-type:device_code'] },
      'invalid_client_metadata',
    ],
    [
      'a plain http redirect',
      { redirect_uris: ['http://client.example/callback'] },
      'invalid_redirect_uri',
    ],
    [
      'a custom scheme redirect',
      { application_type: 'native', redirect_uris: ['com.example.app:/callback'] },
      'invalid_redirect_uri',
    ],
    [
      'a client secret',
      { token_endpoint_auth_method: 'client_secret_basic' },
      'invalid_client_metadata',
    ],
    ["one of mem's own names", { client_name: 'mem for Mac' }, 'invalid_client_metadata'],
    [
      "one of mem's own names in another case",
      { client_name: 'MEM   for  mac' },
      'invalid_client_metadata',
    ],
  ])('refuses a registration asking for %s', async (_case, metadata, error) => {
    const response = await register(metadata);

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe(error);
  });

  describe('once registered', () => {
    let clientId: string;

    beforeAll(async () => {
      clientId = (await register({})).json<{ client_id: string }>().client_id;
    });

    const thirdPartyUrl = () => {
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: THIRD_PARTY_REDIRECT,
        scope: 'tasks:read',
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      });
      return `/oauth/auth?${params.toString()}`;
    };

    const expiresAt = async () =>
      (
        await database.app
          .selectFrom('oidcPayloads')
          .select('expiresAt')
          .where('type', '=', 'Client')
          .where('id', '=', clientId)
          .executeTakeFirstOrThrow()
      ).expiresAt;

    it('asks for a sign-in even when the browser is already signed in', async () => {
      const session = browser();
      const first = location(await session.get(authorizationUrl(pkce())));
      const consent = location(await session.get(await signIn(session, first)));
      await session.get(location(await session.postForm(`${consent}/confirm`, {})));

      const interaction = location(await session.get(thirdPartyUrl()));
      const page = await session.get(interaction);

      expect(page.body).toContain('name="password"');
    });

    it('labels it unverified and names the site it sends you to', async () => {
      const session = browser();
      const interaction = location(await session.get(thirdPartyUrl()));
      const consent = await session.get(
        location(await session.get(await signIn(session, interaction))),
      );

      expect(consent.body).toContain('An MCP client (unverified app)');
      expect(consent.body).toContain('<strong>client.example</strong>');
    });

    it('lapses unless it is granted access, and is kept once it is', async () => {
      const lapsesAt = await expiresAt();
      const session = browser();
      const interaction = location(await session.get(thirdPartyUrl()));
      const consent = location(await session.get(await signIn(session, interaction)));

      const approved = await session.postForm(`${consent}/confirm`, {});

      expect(lapsesAt).toBeInstanceOf(Date);
      expect(approved.statusCode).toBe(303);
      expect(await expiresAt()).toBeNull();
    });
  });
});

describe('bootstrapping the owner', () => {
  it("creates the owner's Inbox", async () => {
    const inbox = await database.app
      .selectFrom('categories')
      .select(['name', 'isInbox'])
      .where('userId', '=', server.ownerId)
      .executeTakeFirst();

    expect(inbox).toEqual({ name: 'Inbox', isInbox: true });
  });

  it('stores only hashes of the recovery codes', async () => {
    const rows = await database.app
      .selectFrom('recoveryCodes')
      .select('codeHash')
      .where('userId', '=', server.ownerId)
      .execute();

    expect(rows).toHaveLength(10);
    expect(rows.map((row) => row.codeHash)).not.toContain(server.recoveryCodes[1]);
  });

  it('refuses to create a second owner', async () => {
    await expect(
      bootstrapOwner(database.app, server.config.totpKey, {
        displayName: 'Intruder',
        password: 'another long password',
        totpSecret: 'JBSWY3DPEHPK3PXP',
      }),
    ).rejects.toThrow(OwnerBootstrapError);
  });
});
