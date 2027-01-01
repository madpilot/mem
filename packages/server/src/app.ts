import { randomBytes } from 'node:crypto';
import formbody from '@fastify/formbody';
import middie from '@fastify/middie';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type Provider from 'oidc-provider';
import type { ServerConfig } from './config.js';
import type { Database } from './db/schema.js';
import { Authenticator } from './api/authenticate.js';
import { registerApi } from './api/register.js';
import { registerInteractions } from './auth/interactions.js';
import { PASSKEYS_JS } from './auth/passkeys-script.js';
import { Passkeys, relyingParty } from './auth/passkeys.js';
import { clientNetwork } from './auth/network.js';
import { RequestLimiter } from './auth/request-limiter.js';
import { LoginThrottle } from './auth/throttle.js';
import type { LockoutLimits } from './auth/throttle.js';
import type { Clock } from './auth/interactions.js';
import { apiResource, createProvider, mcpResource, PROVIDER_PATH_PREFIX } from './auth/provider.js';
import { API_SCOPES, Scope } from './auth/scopes.js';
import { AUTH_CSS } from './auth/views.js';
import { registerWebLogin } from './auth/web-login.js';
import { isTokenResponse, WebSessions } from './auth/web-session.js';
import { MCP_PATH, registerMcp } from './mcp/endpoint.js';
import type { ChangeFeed } from './sync/change-listener.js';
import { DEFAULT_STREAM_OPTIONS } from './sync/stream.js';
import type { StreamOptions } from './sync/stream.js';
import { registerWebApp } from './web-app.js';

export type RateLimits = LockoutLimits & {
  /** Requests each address may make to the OAuth and sign-in endpoints in a minute. */
  authRequestsPerMinute: number;
  /** API requests each grant may make in a minute. */
  apiRequestsPerMinutePerGrant: number;
  /** API requests with a missing or invalid token each client network may make in a minute. */
  apiAuthFailuresPerMinute: number;
};

export const DEFAULT_RATE_LIMITS: RateLimits = {
  // A sign-in takes about eight requests, and the CLI polls the token endpoint every 5 seconds.
  authRequestsPerMinute: 60,
  // Generous for a person; it stops a runaway script or a leaked token from flooding the server.
  apiRequestsPerMinutePerGrant: 300,
  // A client refreshes when its token expires, so it sees a 401 every 15 minutes at most.
  apiAuthFailuresPerMinute: 30,
  failuresBeforeLockout: 5,
  firstLockoutSeconds: 60,
  maxLockoutSeconds: 60 * 60,
};

export type AppDependencies = {
  db: Kysely<Database>;
  config: ServerConfig;
  /** Where the change stream hears about committed writes. */
  changes: ChangeFeed;
  stream?: StreamOptions;
  clock?: Clock;
  logger?: boolean;
  limits?: RateLimits;
  /** The built web app's folder. Without one, or if it's empty, the server serves only its API. */
  webRoot?: string | undefined;
};

export type App = {
  app: FastifyInstance;
  provider: Provider;
};

const SECURITY_HEADERS: Record<string, string> = {
  // No form-action: after sign-in the browser is redirected to the client's own redirect URI,
  // which form-action would block in some browsers.
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; " +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  // No preload: joining the browsers' preload list is the operator's decision, not mem's.
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  // The web app's own pages may ask where the browser is, to save a place for a location
  // reminder. Nothing framed or from elsewhere can.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
};

const OPENID_CONFIGURATION = '/.well-known/openid-configuration';
// RFC 8414 metadata. MCP clients look here first. oidc-provider serves the same document only
// under the OpenID Connect name, so requests here are rewritten to it.
const AUTHORIZATION_SERVER_METADATA = '/.well-known/oauth-authorization-server';

/** Builds the HTTP server: OAuth, sign-in pages and metadata. */
const decodedPath = (url: string): string => {
  try {
    return decodeURIComponent(url);
  } catch {
    // The router refuses a malformed path too, so it reaches no handler either way.
    return url;
  }
};

export const buildApp = async ({
  db,
  config,
  changes,
  stream = DEFAULT_STREAM_OPTIONS,
  clock = () => new Date(),
  logger = false,
  limits = DEFAULT_RATE_LIMITS,
  webRoot,
}: AppDependencies): Promise<App> => {
  // What Fastify does with a hop count, which its types don't accept: trust the nearest n hops.
  const trustProxy = (_address: string, hop: number) => hop < config.trustProxy;
  const app = Fastify({
    trustProxy,
    logger,
    ajv: {
      customOptions: {
        // The API rejects unknown fields rather than quietly dropping them.
        removeAdditional: false,
        // Defaults are applied in code. Ajv applies them inside every oneOf branch it tries, which
        // can make a valid body match no branch at all.
        useDefaults: false,
        // OpenAPI keywords such as discriminator, and defaults inside allOf, are annotations here.
        strict: false,
      },
    },
  });

  // Added before middie, whose hook hands /oauth/ requests to oidc-provider and never returns them.
  const limiter = new RequestLimiter(limits.authRequestsPerMinute, clock);
  app.addHook('onRequest', async (request, reply) => {
    // Decoded first: the router decodes the path, so /%69nteraction/... reaches the sign-in routes.
    // routeOptions can't stand in, because middie's /oauth/ paths have no route.
    const path = decodedPath(request.url);
    if (!path.startsWith(PROVIDER_PATH_PREFIX) && !path.startsWith('/interaction/')) {
      return;
    }
    const wait = limiter.hit(clientNetwork(request.ip));
    if (wait > 0) {
      request.log.warn({ ip: request.ip }, 'auth request rate limit reached');
      return reply
        .code(429)
        .header('Retry-After', String(wait))
        .type('text/plain; charset=utf-8')
        .send('Too many requests. Try again in a minute.');
    }
  });

  await app.register(middie);
  await app.register(formbody);

  const provider = createProvider({ db, config });
  const handleOAuth = provider.callback();

  app.use((_req, res, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
    next();
  });

  app.use((req, res, next) => {
    const [path = '', query] = (req.url ?? '').split('?', 2);
    if (path === AUTHORIZATION_SERVER_METADATA) {
      req.url = query === undefined ? OPENID_CONFIGURATION : `${OPENID_CONFIGURATION}?${query}`;
    }
    if (
      path.startsWith(PROVIDER_PATH_PREFIX) ||
      req.url === OPENID_CONFIGURATION ||
      path === AUTHORIZATION_SERVER_METADATA
    ) {
      void handleOAuth(req, res);
      return;
    }
    next();
  });

  const resource = apiResource(config.publicUrl);
  const sessions = new WebSessions({
    db,
    publicUrl: config.publicUrl,
    cookieKeys: config.cookieKeys,
    encryptionKey: config.totpKey,
    clock,
    // In-process, through the same route a client would use, so the token endpoint's own checks
    // and rate limits all apply. oidc-provider has no call for this outside HTTP.
    tokenEndpoint: async (form, ip) => {
      const response = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        remoteAddress: ip,
        headers: {
          host: config.publicUrl.host,
          'content-type': 'application/x-www-form-urlencoded',
          'x-forwarded-proto': config.publicUrl.protocol.replace(':', ''),
        },
        payload: new URLSearchParams(form).toString(),
      });
      const body: unknown = response.statusCode === 200 ? response.json() : undefined;
      return isTokenResponse(body) ? body : undefined;
    },
    ownerOf: async (accessToken) => {
      const token = await provider.AccessToken.find(accessToken);
      return token?.grantId === undefined
        ? undefined
        : { accountId: token.accountId, grantId: token.grantId };
    },
    revokeGrant: async (grantId) => {
      await (await provider.Grant.find(grantId))?.destroy();
    },
  });
  registerWebLogin(app, sessions, config.publicUrl.origin);

  const protectedResourceMetadata = {
    resource,
    authorization_servers: [config.publicUrl.origin],
    scopes_supported: API_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'mem API',
  };
  const mcp = mcpResource(config.publicUrl);
  const mcpMetadataUrl = `${config.publicUrl.origin}/.well-known/oauth-protected-resource${MCP_PATH}`;
  const mcpMetadata = {
    resource: mcp,
    authorization_servers: [config.publicUrl.origin],
    // Only reading is offered, so a client that asks for everything listed gets read-only access.
    // Writing needs tasks:write asked for by name, which the consent page then lists.
    scopes_supported: [Scope.TasksRead],
    bearer_methods_supported: ['header'],
    resource_name: 'mem',
  };
  // RFC 9728 puts the metadata for https://host/v1 at /.well-known/oauth-protected-resource/v1.
  app.get('/.well-known/oauth-protected-resource/v1', () => protectedResourceMetadata);
  app.get(`/.well-known/oauth-protected-resource${MCP_PATH}`, () => mcpMetadata);
  // Some MCP clients only try the root. mem's own clients never look, so it describes /mcp.
  app.get('/.well-known/oauth-protected-resource', () => mcpMetadata);

  app.get('/assets/auth.css', (_request, reply) =>
    reply
      .type('text/css; charset=utf-8')
      .header('Cache-Control', 'public, max-age=3600')
      .send(AUTH_CSS),
  );
  app.get('/assets/passkeys.js', (_request, reply) =>
    reply
      .type('text/javascript; charset=utf-8')
      .header('Cache-Control', 'public, max-age=3600')
      .send(PASSKEYS_JS),
  );
  app.get('/healthz', () => ({ status: 'ok' }));

  const relaySecret = randomBytes(32).toString('base64url');
  await registerApi(app, {
    db,
    provider,
    clock,
    resource,
    resourceMetadataUrl: `${config.publicUrl.origin}/.well-known/oauth-protected-resource/v1`,
    sessions,
    origin: config.publicUrl.origin,
    requestsPerMinutePerGrant: limits.apiRequestsPerMinutePerGrant,
    authFailuresPerMinute: limits.apiAuthFailuresPerMinute,
    changes,
    stream,
    relay: { secret: relaySecret, resource: mcp },
  });

  await registerMcp(app, {
    authenticator: new Authenticator({
      provider,
      resource: mcp,
      resourceMetadataUrl: mcpMetadataUrl,
      limiter: new RequestLimiter(limits.apiRequestsPerMinutePerGrant, clock),
      failureLimiter: new RequestLimiter(limits.apiAuthFailuresPerMinute, clock),
      origin: config.publicUrl.origin,
      scope: Scope.TasksRead,
    }),
    origin: config.publicUrl.origin,
    resourceMetadataUrl: mcpMetadataUrl,
    relaySecret,
  });

  registerInteractions(app, {
    db,
    provider,
    totpKey: config.totpKey,
    passkeys: new Passkeys(db, relyingParty(config.publicUrl)),
    throttle: new LoginThrottle(db, limits),
    clock,
    origin: config.publicUrl.origin,
  });

  if (webRoot !== undefined && !(await registerWebApp(app, webRoot))) {
    app.log.info({ webRoot }, 'the web app has not been built, so only the API is served');
  }

  return { app, provider };
};
