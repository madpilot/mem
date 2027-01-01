import { Browser, location, pkce } from './http.js';
import type { Pkce } from './http.js';
import { ORIGIN, OWNER_PASSWORD } from './server.js';
import type { TestServer } from './server.js';

const REDIRECT_URI = 'au.id.eftos.myles.mem:/oauth/callback';

/** Starts the Mac client's authorization code flow, returning the interaction URL. */
export const startAuthorization = async (
  session: Browser,
  scope = 'tasks:read',
  challenge: Pkce = pkce(),
): Promise<string> => {
  const params = new URLSearchParams({
    client_id: 'mem-macos',
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope,
    code_challenge: challenge.challenge,
    code_challenge_method: 'S256',
  });
  return location(await session.get(`/oauth/auth?${params.toString()}`));
};

export type IssuedTokens = {
  accessToken: string;
  refreshToken: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token: string;
};

/**
 * Runs the whole flow — password sign-in, consent and code exchange — and returns the tokens.
 * Declines the passkey offer if the account has no passkey.
 */
export const issueTokens = async (server: TestServer, scope: string): Promise<IssuedTokens> => {
  const session = new Browser(server.app, ORIGIN);
  const challenge = pkce();
  const interaction = await startAuthorization(session, scope, challenge);
  const signedIn = await session.postForm(`${interaction}/login`, {
    password: OWNER_PASSWORD,
    code: server.nextTotpCode(),
  });
  const resume =
    signedIn.statusCode === 200
      ? location(await session.postForm(`${interaction}/passkey/skip`, {}))
      : location(signedIn);
  const consent = location(await session.get(resume));
  const callback = new URL(
    location(await session.get(location(await session.postForm(`${consent}/confirm`, {})))),
  );
  const response = await session.postForm(
    '/oauth/token',
    {
      grant_type: 'authorization_code',
      code: callback.searchParams.get('code') ?? '',
      redirect_uri: REDIRECT_URI,
      client_id: 'mem-macos',
      code_verifier: challenge.verifier,
    },
    null,
  );
  const body = response.json<TokenResponse>();
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
};

/** A browser signed in to the web app, and where the sign-in sent it. */
export type WebSignIn = {
  browser: Browser;
  landedOn: string;
  /** The `Set-Cookie` header that created the session. */
  sessionCookie: string;
};

/**
 * Signs in to the web app the way a browser does: through the server's own sign-in, consent and
 * callback. Returns the browser, holding the session cookie, and where the callback sent it.
 */
export const signInToWeb = async (server: TestServer, returnTo = '/'): Promise<WebSignIn> => {
  const browser = new Browser(server.app, ORIGIN);
  const authorize = location(
    await browser.get(`/auth/web/login?returnTo=${encodeURIComponent(returnTo)}`),
  );
  const interaction = location(await browser.get(authorize));
  const signedIn = await browser.postForm(`${interaction}/login`, {
    password: OWNER_PASSWORD,
    code: server.nextTotpCode(),
  });
  const resume =
    signedIn.statusCode === 200
      ? location(await browser.postForm(`${interaction}/passkey/skip`, {}))
      : location(signedIn);
  const consent = location(await browser.get(resume));
  const callback = location(
    await browser.get(location(await browser.postForm(`${consent}/confirm`, {}))),
  );
  const finished = await browser.get(callback);
  const setCookie = finished.headers['set-cookie'];
  const sessionCookie =
    (typeof setCookie === 'string' ? [setCookie] : (setCookie ?? [])).find((cookie) =>
      cookie.startsWith('__Host-mem_session='),
    ) ?? '';
  return { browser, landedOn: location(finished), sessionCookie };
};

/** Where the test MCP client says it redirects to. */
export const MCP_CLIENT_REDIRECT = 'https://client.example/callback';

/**
 * Registers an MCP client the way claude.ai does, through dynamic client registration, then runs
 * its flow for a token bound to `/mcp` and returns the tokens.
 */
export const issueMcpTokens = async (server: TestServer, scope: string): Promise<IssuedTokens> => {
  const session = new Browser(server.app, ORIGIN);
  const registered = await session.request({
    method: 'POST',
    url: '/oauth/reg',
    headers: { 'content-type': 'application/json' },
    payload: {
      client_name: 'An MCP client',
      redirect_uris: [MCP_CLIENT_REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  });
  const clientId = registered.json<{ client_id: string }>().client_id;
  const resource = `${ORIGIN}/mcp`;
  const challenge = pkce();
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: MCP_CLIENT_REDIRECT,
    scope,
    resource,
    code_challenge: challenge.challenge,
    code_challenge_method: 'S256',
  });
  const interaction = location(await session.get(`/oauth/auth?${params.toString()}`));
  const signedIn = await session.postForm(`${interaction}/login`, {
    password: OWNER_PASSWORD,
    code: server.nextTotpCode(),
  });
  const resume =
    signedIn.statusCode === 200
      ? location(await session.postForm(`${interaction}/passkey/skip`, {}))
      : location(signedIn);
  const consent = location(await session.get(resume));
  const callback = new URL(
    location(await session.get(location(await session.postForm(`${consent}/confirm`, {})))),
  );
  const response = await session.postForm(
    '/oauth/token',
    {
      grant_type: 'authorization_code',
      code: callback.searchParams.get('code') ?? '',
      redirect_uri: MCP_CLIENT_REDIRECT,
      client_id: clientId,
      code_verifier: challenge.verifier,
      resource,
    },
    null,
  );
  const body = response.json<TokenResponse>();
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
};
