import { CliError } from './errors.js';
import type { Sleep } from './lock.js';
import type { StoredTokens } from './tokens.js';

export const CLIENT_ID = 'mem-cli';
export const SCOPE = 'tasks:read tasks:write';

/** What talking to the authorization server needs. */
export type OAuthDependencies = {
  fetch: typeof fetch;
  sleep: Sleep;
  now: () => Date;
};

/** The codes the user confirms in a browser. */
export type DeviceAuthorization = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  /** The verification URI with the code filled in, if the server sends one. */
  verificationUriComplete: string | undefined;
  intervalSeconds: number;
  expiresInSeconds: number;
};

type Json = Record<string, unknown>;

const stringField = (body: Json, field: string): string | undefined => {
  const value = body[field];
  return typeof value === 'string' ? value : undefined;
};

const numberField = (body: Json, field: string): number | undefined => {
  const value = body[field];
  return typeof value === 'number' ? value : undefined;
};

const postForm = async (
  deps: OAuthDependencies,
  url: string,
  form: Record<string, string>,
): Promise<{ status: number; body: Json }> => {
  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
    });
  } catch (error) {
    throw new CliError(`Couldn't reach ${new URL(url).origin}: ${String(error)}`);
  }
  const body: unknown = await response.json().catch(() => ({}));
  return {
    status: response.status,
    body: typeof body === 'object' && body !== null ? { ...body } : {},
  };
};

const tokensFrom = (body: Json, now: Date): StoredTokens => {
  const accessToken = stringField(body, 'access_token');
  const refreshToken = stringField(body, 'refresh_token');
  const expiresIn = numberField(body, 'expires_in');
  if (accessToken === undefined || refreshToken === undefined || expiresIn === undefined) {
    throw new CliError('The server sent an incomplete token response.');
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
  };
};

const describe = (body: Json): string =>
  stringField(body, 'error_description') ?? stringField(body, 'error') ?? 'unknown error';

/** Starts the device authorization grant (RFC 8628). */
export const startDeviceLogin = async (
  server: string,
  deps: OAuthDependencies,
): Promise<DeviceAuthorization> => {
  const { status, body } = await postForm(deps, `${server}/oauth/device/auth`, {
    client_id: CLIENT_ID,
    scope: SCOPE,
  });
  const deviceCode = stringField(body, 'device_code');
  const userCode = stringField(body, 'user_code');
  const verificationUri = stringField(body, 'verification_uri');
  if (
    status !== 200 ||
    deviceCode === undefined ||
    userCode === undefined ||
    verificationUri === undefined
  ) {
    throw new CliError(`The server refused to start sign-in: ${describe(body)}`);
  }
  return {
    deviceCode,
    userCode,
    verificationUri,
    verificationUriComplete: stringField(body, 'verification_uri_complete'),
    intervalSeconds: numberField(body, 'interval') ?? 5,
    expiresInSeconds: numberField(body, 'expires_in') ?? 600,
  };
};

/** Polls until the user confirms the code in a browser, refuses it, or it expires. */
export const pollForTokens = async (
  server: string,
  authorization: DeviceAuthorization,
  deps: OAuthDependencies,
): Promise<StoredTokens> => {
  const deadline = deps.now().getTime() + authorization.expiresInSeconds * 1000;
  let interval = authorization.intervalSeconds;
  while (deps.now().getTime() < deadline) {
    await deps.sleep(interval * 1000);
    const { status, body } = await postForm(deps, `${server}/oauth/token`, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: authorization.deviceCode,
      client_id: CLIENT_ID,
    });
    if (status === 200) {
      return tokensFrom(body, deps.now());
    }
    switch (stringField(body, 'error')) {
      case 'authorization_pending':
        break;
      // RFC 8628 asks clients to wait 5 seconds longer after every slow_down.
      case 'slow_down':
        interval += 5;
        break;
      case 'access_denied':
        throw new CliError('Sign-in was refused in the browser.');
      case 'expired_token':
        throw new CliError('The sign-in code expired. Run mem login again.');
      default:
        throw new CliError(`Sign-in failed: ${describe(body)}`);
    }
  }
  throw new CliError('The sign-in code expired. Run mem login again.');
};

/** Swaps a refresh token for new tokens. Returns `undefined` if the grant is gone. */
export const refreshTokens = async (
  server: string,
  refreshToken: string,
  deps: OAuthDependencies,
): Promise<StoredTokens | undefined> => {
  const { status, body } = await postForm(deps, `${server}/oauth/token`, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });
  if (status === 200) {
    return tokensFrom(body, deps.now());
  }
  if (stringField(body, 'error') === 'invalid_grant') {
    return undefined;
  }
  throw new CliError(`Couldn't refresh the sign-in: ${describe(body)}`);
};
