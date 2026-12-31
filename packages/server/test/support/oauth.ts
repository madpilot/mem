import { Browser, location, pkce } from './http.js';
import type { Pkce } from './http.js';
import { ORIGIN, OWNER_PASSWORD } from './server.js';
import type { TestServer } from './server.js';

const REDIRECT_URI = 'http://127.0.0.1:5555/oauth/callback';

/** Starts the desktop client's authorization code flow, returning the interaction URL. */
export const startAuthorization = async (
  session: Browser,
  scope = 'tasks:read',
  challenge: Pkce = pkce(),
): Promise<string> => {
  const params = new URLSearchParams({
    client_id: 'mem-desktop',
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
      client_id: 'mem-desktop',
      code_verifier: challenge.verifier,
    },
    null,
  );
  const body = response.json<TokenResponse>();
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
};
