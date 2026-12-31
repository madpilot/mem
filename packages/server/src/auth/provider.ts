import Provider, { errors } from 'oidc-provider';
import type { ClientMetadata, Configuration } from 'oidc-provider';
import type { Kysely } from 'kysely';
import type { ServerConfig } from '../config.js';
import type { Database } from '../db/schema.js';
import { postgresAdapter } from './adapter.js';
import { API_SCOPES } from './scopes.js';
import { deviceCodePage, deviceConfirmPage, deviceSuccessPage, errorPage } from './views.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

/** Paths oidc-provider serves. Everything else is a Fastify route. */
export const PROVIDER_PATH_PREFIX = '/oauth/';

/** First-party clients. Others register themselves through dynamic client registration. */
export const STATIC_CLIENTS: Array<ClientMetadata> = [
  {
    client_id: 'mem-cli',
    client_name: 'mem CLI',
    application_type: 'native',
    grant_types: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
    response_types: [],
    redirect_uris: [],
    token_endpoint_auth_method: 'none',
  },
  {
    client_id: 'mem-desktop',
    client_name: 'mem desktop',
    application_type: 'native',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    // A native loopback redirect matches any port, so the desktop app can pick a free one.
    redirect_uris: ['http://127.0.0.1/oauth/callback'],
    token_endpoint_auth_method: 'none',
  },
];

/** The resource indicator, and access token audience, for the REST API. */
export const apiResource = (publicUrl: URL): string => new URL('/v1', publicUrl).href;

export type ProviderDependencies = {
  db: Kysely<Database>;
  config: ServerConfig;
};

export const createProvider = ({ db, config }: ProviderDependencies): Provider => {
  const resource = apiResource(config.publicUrl);

  const configuration: Configuration = {
    adapter: postgresAdapter(db),
    clients: STATIC_CLIENTS,
    async findAccount(_ctx, sub) {
      const user = await db
        .selectFrom('users')
        .select('id')
        .where('id', '=', sub)
        .executeTakeFirst();
      if (user === undefined) {
        return undefined;
      }
      return { accountId: user.id, claims: () => ({ sub: user.id }) };
    },
    jwks: config.jwks,
    cookies: { keys: config.cookieKeys },
    scopes: ['openid', 'offline_access'],
    claims: { openid: ['sub'] },
    pkce: { required: () => true },
    // A spent refresh token presented again revokes the whole grant. See security.md.
    rotateRefreshToken: true,
    // Clients don't have to ask for offline_access: any client allowed the refresh grant gets one.
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    ttl: {
      AccessToken: 15 * MINUTE,
      AuthorizationCode: MINUTE,
      DeviceCode: 10 * MINUTE,
      Interaction: 60 * MINUTE,
      Session: 14 * DAY,
      // Each rotation issues a fresh token, so this is an idle limit, not an absolute one.
      RefreshToken: 90 * DAY,
      // A grant outlives its refresh tokens, so after a year you sign in again.
      Grant: 365 * DAY,
    },
    routes: {
      authorization: '/oauth/auth',
      token: '/oauth/token',
      device_authorization: '/oauth/device/auth',
      code_verification: '/oauth/device',
      registration: '/oauth/reg',
      revocation: '/oauth/revoke',
      jwks: '/oauth/jwks',
      userinfo: '/oauth/me',
      end_session: '/oauth/session/end',
      pushed_authorization_request: '/oauth/par',
    },
    interactions: {
      url: (_ctx, interaction) => `/interaction/${interaction.uid}`,
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: true },
      revocation: { enabled: true },
      deviceFlow: {
        enabled: true,
        userCodeInputSource(ctx, form, _out, err) {
          ctx.type = 'html';
          ctx.body = deviceCodePage(
            form,
            err === undefined ? undefined : 'That code didn’t work. Check it and try again.',
          );
        },
        userCodeConfirmSource(ctx, form, client, _deviceInfo, userCode) {
          ctx.type = 'html';
          ctx.body = deviceConfirmPage(form, client.clientName ?? client.clientId, userCode);
        },
        successSource(ctx) {
          const client = ctx.oidc.client;
          ctx.type = 'html';
          ctx.body = deviceSuccessPage(client?.clientName ?? client?.clientId ?? 'Your device');
        },
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resource,
        useGrantedResource: () => true,
        getResourceServerInfo(_ctx, indicator) {
          if (indicator !== resource) {
            throw new errors.InvalidTarget();
          }
          return {
            scope: API_SCOPES.join(' '),
            audience: resource,
            accessTokenTTL: 15 * MINUTE,
            accessTokenFormat: 'opaque',
          };
        },
      },
    },
    clientBasedCORS: () => false,
    renderError(ctx, out) {
      ctx.type = 'html';
      ctx.body = errorPage(out.error_description ?? out.error);
    },
  };

  const provider = new Provider(config.publicUrl.origin, configuration);
  provider.proxy = config.trustProxy;
  return provider;
};
