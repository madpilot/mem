import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Clock } from './interactions.js';
import type { Database } from '../db/schema.js';
import { decryptSecret, encryptSecret } from './crypto.js';

/** The web app's OAuth client. The BFF signs in as it; the browser never holds its tokens. */
export const WEB_CLIENT_ID = 'mem-web';
export const WEB_CALLBACK_PATH = '/auth/web/callback';

export const SESSION_COOKIE = '__Host-mem_session';
/** Holds the state and PKCE verifier while the browser is away signing in. */
export const LOGIN_COOKIE = '__Host-mem_login';

/** How long a session lasts without being used. Each use, at most hourly, pushes it back. */
export const SESSION_IDLE_SECONDS = 14 * 24 * 60 * 60;
const TOUCH_AFTER_MS = 60 * 60 * 1000;
/** Refreshed this long before expiry, so a request never reaches the API with a dying token. */
const REFRESH_MARGIN_MS = 60 * 1000;
const LOGIN_TTL_MS = 10 * 60 * 1000;

/** The token endpoint's answer, or `undefined` when it refused. */
export type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
};

/** Posts a form to the token endpoint, on behalf of the browser at `ip`. */
export type TokenEndpoint = (
  form: Record<string, string>,
  ip: string,
) => Promise<TokenResponse | undefined>;

/** Looks up which account an access token was issued to. */
export type AccountOf = (accessToken: string) => Promise<string | undefined>;

/** Revokes the grant an access token belongs to. */
export type RevokeGrant = (accessToken: string) => Promise<void>;

export type WebSessionOptions = {
  db: Kysely<Database>;
  publicUrl: URL;
  /** Signs the login cookie. The first signs; the rest still verify. */
  cookieKeys: Array<string>;
  /** Encrypts the tokens at rest. */
  encryptionKey: Buffer;
  clock: Clock;
  tokenEndpoint: TokenEndpoint;
  accountOf: AccountOf;
  revokeGrant: RevokeGrant;
};

/** A sign-in in progress: where to send the browser, and the cookie that finishes it. */
export type LoginStart = {
  authorizeUrl: string;
  loginCookie: string;
};

/** Who is signing in, recorded against the session. */
export type BrowserDetails = {
  ip: string;
  userAgent: string | undefined;
};

/** A finished sign-in: the session cookie's value, and where the browser was headed. */
export type FinishedLogin = {
  sessionId: string;
  returnTo: string;
};

type StoredTokens = {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  accessExpiresAt: number;
};

type PendingLogin = {
  state: string;
  verifier: string;
  returnTo: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const isTokenResponse = (value: unknown): value is TokenResponse =>
  isRecord(value) &&
  typeof value.access_token === 'string' &&
  typeof value.refresh_token === 'string' &&
  typeof value.expires_in === 'number';

const isStoredTokens = (value: unknown): value is StoredTokens =>
  isRecord(value) &&
  typeof value.accessToken === 'string' &&
  typeof value.refreshToken === 'string' &&
  typeof value.accessExpiresAt === 'number';

const isPendingLogin = (value: unknown): value is PendingLogin =>
  isRecord(value) &&
  typeof value.state === 'string' &&
  typeof value.verifier === 'string' &&
  typeof value.returnTo === 'string' &&
  typeof value.expiresAt === 'number';

/** Parses JSON, giving `undefined` rather than throwing for text that isn't. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('base64url');

/** A cookie's value from a `Cookie` header. */
export const readCookie = (header: string | undefined, name: string): string | undefined => {
  for (const pair of (header ?? '').split(';')) {
    const separator = pair.indexOf('=');
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }
  return undefined;
};

/** Only paths on this origin, so the callback can't be used as an open redirect. */
export const safeReturnPath = (returnTo: unknown): string =>
  typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//')
    ? returnTo
    : '/';

/**
 * The web app's backend-for-frontend sessions. The server runs the authorization code flow as the
 * `mem-web` client and keeps the tokens, encrypted, in `web_sessions`. The browser holds only an
 * opaque cookie, which XSS can't read.
 */
export class WebSessions {
  constructor(private readonly options: WebSessionOptions) {}

  get redirectUri(): string {
    return new URL(WEB_CALLBACK_PATH, this.options.publicUrl).href;
  }

  start(returnTo: unknown): LoginStart {
    const verifier = randomBytes(32).toString('base64url');
    const pending: PendingLogin = {
      state: randomBytes(16).toString('base64url'),
      verifier,
      returnTo: safeReturnPath(returnTo),
      expiresAt: this.options.clock().getTime() + LOGIN_TTL_MS,
    };
    const params = new URLSearchParams({
      client_id: WEB_CLIENT_ID,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      scope: 'tasks:read tasks:write categories:write',
      code_challenge: sha256(verifier),
      code_challenge_method: 'S256',
      state: pending.state,
    });
    return {
      authorizeUrl: `/oauth/auth?${params.toString()}`,
      loginCookie: this.sign(JSON.stringify(pending)),
    };
  }

  /**
   * Exchanges the code the browser came back with. Returns the new session's cookie value and
   * where to send the browser, or `undefined` if the sign-in can't be finished.
   */
  async finish(
    loginCookie: string | undefined,
    code: unknown,
    state: unknown,
    browser: BrowserDetails,
  ): Promise<FinishedLogin | undefined> {
    const pending = this.readPending(loginCookie);
    if (pending === undefined || typeof code !== 'string' || state !== pending.state) {
      return undefined;
    }
    const tokens = await this.options.tokenEndpoint(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
        client_id: WEB_CLIENT_ID,
        code_verifier: pending.verifier,
      },
      browser.ip,
    );
    const userId =
      tokens === undefined ? undefined : await this.options.accountOf(tokens.access_token);
    if (tokens === undefined || userId === undefined) {
      return undefined;
    }

    const sessionId = randomBytes(32).toString('base64url');
    const now = this.options.clock();
    await this.options.db
      .insertInto('webSessions')
      .values({
        userId,
        sessionHash: sha256(sessionId),
        tokensEncrypted: this.encrypt(this.stored(tokens)),
        userAgent: browser.userAgent ?? null,
        ip: browser.ip,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: new Date(now.getTime() + SESSION_IDLE_SECONDS * 1000),
      })
      .execute();
    return { sessionId, returnTo: pending.returnTo };
  }

  /**
   * A live access token for the session, refreshed first if it's about to expire. Returns
   * `undefined` when the session has expired or its grant was revoked, and forgets it.
   */
  async accessToken(sessionId: string, ip: string): Promise<string | undefined> {
    const now = this.options.clock();
    // The row lock makes a second request wait out the first one's refresh and then use its new
    // token. Refreshing twice would present a spent refresh token, which revokes the grant.
    return this.options.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('webSessions')
        .select(['id', 'tokensEncrypted', 'lastSeenAt', 'expiresAt'])
        .where('sessionHash', '=', sha256(sessionId))
        .forUpdate()
        .executeTakeFirst();
      if (row === undefined) {
        return undefined;
      }
      if (row.expiresAt.getTime() <= now.getTime()) {
        await trx.deleteFrom('webSessions').where('id', '=', row.id).execute();
        return undefined;
      }

      let tokens = this.decrypt(row.tokensEncrypted);
      if (tokens === undefined) {
        await trx.deleteFrom('webSessions').where('id', '=', row.id).execute();
        return undefined;
      }
      let refreshed = false;
      if (tokens.accessExpiresAt - REFRESH_MARGIN_MS <= now.getTime()) {
        const fresh = await this.options.tokenEndpoint(
          {
            grant_type: 'refresh_token',
            refresh_token: tokens.refreshToken,
            client_id: WEB_CLIENT_ID,
          },
          ip,
        );
        if (fresh === undefined) {
          await trx.deleteFrom('webSessions').where('id', '=', row.id).execute();
          return undefined;
        }
        tokens = this.stored(fresh);
        refreshed = true;
      }

      if (refreshed || now.getTime() - row.lastSeenAt.getTime() >= TOUCH_AFTER_MS) {
        await trx
          .updateTable('webSessions')
          .set({
            tokensEncrypted: this.encrypt(tokens),
            lastSeenAt: now,
            expiresAt: new Date(now.getTime() + SESSION_IDLE_SECONDS * 1000),
          })
          .where('id', '=', row.id)
          .execute();
      }
      return tokens.accessToken;
    });
  }

  /** Signs out: revokes the session's grant, so its sockets close too, and forgets it. */
  async end(sessionId: string): Promise<void> {
    const row = await this.options.db
      .deleteFrom('webSessions')
      .where('sessionHash', '=', sha256(sessionId))
      .returning('tokensEncrypted')
      .executeTakeFirst();
    const tokens = row === undefined ? undefined : this.decrypt(row.tokensEncrypted);
    if (tokens !== undefined) {
      await this.options.revokeGrant(tokens.accessToken);
    }
  }

  private stored(response: TokenResponse): StoredTokens {
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      accessExpiresAt: this.options.clock().getTime() + response.expires_in * 1000,
    };
  }

  private encrypt(tokens: StoredTokens): Buffer {
    return encryptSecret(this.options.encryptionKey, JSON.stringify(tokens));
  }

  private decrypt(stored: Buffer): StoredTokens | undefined {
    const tokens = parseJson(decryptSecret(this.options.encryptionKey, stored));
    return isStoredTokens(tokens) ? tokens : undefined;
  }

  private sign(payload: string): string {
    const body = Buffer.from(payload).toString('base64url');
    return `${body}.${this.mac(body, this.options.cookieKeys[0] ?? '')}`;
  }

  private readPending(cookie: string | undefined): PendingLogin | undefined {
    const [body, mac] = (cookie ?? '').split('.');
    if (body === undefined || mac === undefined) {
      return undefined;
    }
    const given = Buffer.from(mac);
    const valid = this.options.cookieKeys.some((key) => {
      const expected = Buffer.from(this.mac(body, key));
      return expected.length === given.length && timingSafeEqual(expected, given);
    });
    if (!valid) {
      return undefined;
    }
    const pending = parseJson(Buffer.from(body, 'base64url').toString('utf8'));
    return isPendingLogin(pending) && pending.expiresAt > this.options.clock().getTime()
      ? pending
      : undefined;
  }

  private mac(body: string, key: string): string {
    return createHmac('sha256', key).update(body).digest('base64url');
  }
}
