import type { FastifyReply, FastifyRequest } from 'fastify';
import type Provider from 'oidc-provider';
import { clientNetwork } from '../auth/network.js';
import type { RequestLimiter } from '../auth/request-limiter.js';
import { ApiError } from './problem.js';

/** Who a request acts for, from its access token. */
export type Principal = {
  userId: string;
  grantId: string;
  clientId: string | null;
  scopes: ReadonlySet<string>;
  /** Seconds the access token had left when the request was authenticated. */
  expiresInSeconds: number;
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
};

const tooManyRequests = (seconds: number): ApiError =>
  new ApiError(429, 'Too many requests. Slow down and try again shortly.', {
    'retry-after': String(seconds),
  });

const BEARER = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i;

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
    if (header === undefined) {
      throw this.failed(network, 'Send an access token in the Authorization header.');
    }
    const value = BEARER.exec(header)?.[1];
    const token =
      value === undefined ? undefined : await this.options.provider.AccessToken.find(value);
    const audience = token?.aud;
    const audiences = typeof audience === 'string' ? [audience] : (audience ?? []);
    if (token === undefined || !audiences.includes(this.options.resource)) {
      throw this.failed(network, 'The access token is invalid or has expired.', 'invalid_token');
    }
    if ((await this.options.provider.Grant.find(token.grantId)) === undefined) {
      throw this.failed(network, 'The access token has been revoked.', 'invalid_token');
    }

    const wait = this.options.limiter.hit(token.grantId);
    if (wait > 0) {
      throw tooManyRequests(wait);
    }

    this.principals.set(request, {
      userId: token.accountId,
      grantId: token.grantId,
      clientId: token.clientId ?? null,
      scopes: new Set((token.scope ?? '').split(' ').filter((scope) => scope !== '')),
      // Read from the token rather than the server's clock: oidc-provider stamps expiry with its
      // own, so this stays right even where tests move the server's clock.
      expiresInSeconds: token.remainingTTL,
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
      // The web app's session isn't built yet. Throwing a plain Error, without a status, leaves the
      // oauth2 handler's 401 or 403 as the response.
      session: () => {
        throw new Error('Session sign-in is not available.');
      },
    };
  }

  private failed(network: string, detail: string, error?: string): ApiError {
    this.options.failureLimiter.hit(network);
    return this.unauthorized(detail, error);
  }

  private unauthorized(detail: string, error?: string): ApiError {
    const parameters = [`resource_metadata="${this.options.resourceMetadataUrl}"`];
    if (error !== undefined) {
      parameters.unshift(`error="${error}"`);
    }
    return new ApiError(401, detail, { 'www-authenticate': `Bearer ${parameters.join(', ')}` });
  }
}
