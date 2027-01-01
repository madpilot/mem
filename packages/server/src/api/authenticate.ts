import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type Provider from 'oidc-provider';
import { clientNetwork } from '../auth/network.js';
import type { RequestLimiter } from '../auth/request-limiter.js';
import { readCookie, SESSION_COOKIE } from '../auth/web-session.js';
import type { WebSessions } from '../auth/web-session.js';
import { ApiError } from './problem.js';

/** Who a request acts for, from its access token. */
export type Principal = {
  userId: string;
  grantId: string;
  clientId: string | null;
  scopes: ReadonlySet<string>;
  /** Seconds the access token had left when the request was authenticated. */
  expiresInSeconds: number;
  /** Signed in through the web app's session cookie rather than a bearer token. */
  viaSession: boolean;
};

// Only the web app's own session carries it, never an OAuth client. See security.md.
const ACCOUNT_ADMIN = 'account:admin';

/** Carries the relay's secret on requests the MCP endpoint makes to the API in-process. */
export const RELAY_HEADER = 'x-mem-relay';

/**
 * Lets the MCP endpoint call the API with the token it was given, which was issued for the
 * endpoint rather than the API. Only a request carrying the secret, which never leaves the
 * process, may present a token for `resource`.
 */
export type Relay = {
  secret: string;
  /** The audience relayed tokens are issued for. */
  resource: string;
};

export type AuthenticatorOptions = {
  provider: Provider;
  /** The resource indicator access tokens must be issued for. */
  resource: string;
  /** Where clients find the authorization server, per RFC 9728. */
  resourceMetadataUrl: string;
  /** Counts requests per grant. */
  limiter: RequestLimiter;
  /**
   * Counts requests that fail authentication, per client network. The grant limit can't cover
   * them, and each still costs a token lookup.
   */
  failureLimiter: RequestLimiter;
  /**
   * The web app's sessions, which authenticate with a cookie instead of a bearer token. Without
   * them only a bearer token is taken.
   */
  sessions?: WebSessions | undefined;
  relay?: Relay | undefined;
  /** The scope a client should ask for, named in the challenge a request without a token gets. */
  scope?: string | undefined;
  /** The app's own origin, which cookie-authenticated writes and upgrades must come from. */
  origin: string;
};

const tooManyRequests = (seconds: number): ApiError =>
  new ApiError(429, 'Too many requests. Slow down and try again shortly.', {
    'retry-after': String(seconds),
  });

const BEARER = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i;

/** The token in an `Authorization: Bearer` header, if that's what the header holds. */
export const bearerToken = (header: string | undefined): string | undefined =>
  header === undefined ? undefined : BEARER.exec(header)?.[1];

/**
 * Checks the bearer token on every API request, then the operation's scopes. Tokens are opaque, so
 * each one is looked up in oidc-provider's store; a revoked grant has no tokens left to find.
 */
export class Authenticator {
  private readonly principals = new WeakMap<FastifyRequest, Principal>();

  constructor(private readonly options: AuthenticatorOptions) {}

  /** An `onRequest` hook for API routes. */
  authenticate = async (request: FastifyRequest): Promise<void> => {
    const network = clientNetwork(request.ip);
    const blocked = this.options.failureLimiter.waitFor(network);
    if (blocked > 0) {
      throw tooManyRequests(blocked);
    }

    const header = request.headers.authorization;
    const sessions = this.options.sessions;
    const sessionId =
      header === undefined && sessions !== undefined
        ? readCookie(request.headers.cookie, SESSION_COOKIE)
        : undefined;
    let value: string | undefined;
    if (sessionId !== undefined) {
      if (this.needsOwnOrigin(request) && request.headers.origin !== this.options.origin) {
        throw new ApiError(403, 'Requests with the web session must come from the web app.');
      }
      value = await sessions?.accessToken(sessionId, request.ip);
      if (value === undefined) {
        throw this.failed(network, 'The session has expired. Sign in again.');
      }
    } else if (header === undefined) {
      throw this.failed(network, 'Send an access token in the Authorization header.');
    } else {
      value = bearerToken(header);
    }
    const token =
      value === undefined ? undefined : await this.options.provider.AccessToken.find(value);
    const audience = token?.aud;
    const audiences = typeof audience === 'string' ? [audience] : (audience ?? []);
    if (token === undefined || !audiences.some((candidate) => this.accepts(request, candidate))) {
      throw this.failed(network, 'The access token is invalid or has expired.', 'invalid_token');
    }
    if ((await this.options.provider.Grant.find(token.grantId)) === undefined) {
      throw this.failed(network, 'The access token has been revoked.', 'invalid_token');
    }

    const wait = this.options.limiter.hit(token.grantId);
    if (wait > 0) {
      throw tooManyRequests(wait);
    }

    const scopes = (token.scope ?? '').split(' ').filter((scope) => scope !== '');
    this.principals.set(request, {
      userId: token.accountId,
      grantId: token.grantId,
      clientId: token.clientId ?? null,
      scopes: new Set(sessionId === undefined ? scopes : [...scopes, ACCOUNT_ADMIN]),
      // Read from the token rather than the server's clock: oidc-provider stamps expiry with its
      // own, so this stays right even where tests move the server's clock.
      expiresInSeconds: token.remainingTTL,
      viaSession: sessionId !== undefined,
    });
  };

  /** The principal `authenticate` found. */
  principalOf(request: FastifyRequest): Principal {
    const principal = this.principals.get(request);
    if (principal === undefined) {
      throw this.unauthorized('Send an access token in the Authorization header.');
    }
    return principal;
  }

  /** Whether the grant a principal acts for has been revoked since it was authenticated. */
  async isRevoked(principal: Principal): Promise<boolean> {
    return (await this.options.provider.Grant.find(principal.grantId)) === undefined;
  }

  /** Handlers for the security schemes in the OpenAPI document, named as it names them. */
  securityHandlers() {
    return {
      oauth2: (request: FastifyRequest, _reply: FastifyReply, scopes: Array<string>) => {
        const principal = this.principalOf(request);
        const missing = scopes.filter((scope) => !principal.scopes.has(scope));
        if (missing.length > 0) {
          throw new ApiError(403, `This needs the ${missing.join(' and ')} scope.`, {
            'www-authenticate': `Bearer error="insufficient_scope", scope="${scopes.join(' ')}"`,
          });
        }
      },
      // Throwing a plain Error, without a status, leaves the oauth2 handler's 401 or 403 as the
      // response for a bearer token.
      session: (request: FastifyRequest) => {
        if (!this.principalOf(request).viaSession) {
          throw new Error('Not signed in with the web session.');
        }
      },
    };
  }

  private accepts(request: FastifyRequest, audience: string): boolean {
    if (audience === this.options.resource) {
      return true;
    }
    const relay = this.options.relay;
    if (relay?.resource !== audience) {
      return false;
    }
    return this.isRelayed(request, relay);
  }

  private isRelayed(request: FastifyRequest, relay: Relay): boolean {
    const sent = request.headers[RELAY_HEADER];
    if (typeof sent !== 'string') {
      return false;
    }
    const given = Buffer.from(sent);
    const expected = Buffer.from(relay.secret);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /**
   * Cookies go with cross-site requests that `SameSite` doesn't stop, such as some WebSocket
   * upgrades, so writes and upgrades must say they came from the app. A cross-site read gets
   * nothing back, because CORS is closed.
   */
  private needsOwnOrigin(request: FastifyRequest): boolean {
    const method = request.method;
    return (method !== 'GET' && method !== 'HEAD') || request.headers.upgrade !== undefined;
  }

  private failed(network: string, detail: string, error?: string): ApiError {
    this.options.failureLimiter.hit(network);
    return this.unauthorized(detail, error);
  }

  private unauthorized(detail: string, error?: string): ApiError {
    const parameters = [`resource_metadata="${this.options.resourceMetadataUrl}"`];
    if (this.options.scope !== undefined) {
      parameters.push(`scope="${this.options.scope}"`);
    }
    if (error !== undefined) {
      parameters.unshift(`error="${error}"`);
    }
    return new ApiError(401, detail, { 'www-authenticate': `Bearer ${parameters.join(', ')}` });
  }
}
