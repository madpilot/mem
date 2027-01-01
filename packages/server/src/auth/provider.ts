import Provider, { errors, interactionPolicy } from 'oidc-provider';
import type { ClientMetadata, Configuration, KoaContextWithOIDC } from 'oidc-provider';
import type { Kysely } from 'kysely';
import type { ServerConfig } from '../config.js';
import type { Database } from '../db/schema.js';
import { postgresAdapter } from './adapter.js';
import { API_SCOPES, MCP_SCOPES } from './scopes.js';
import { WEB_CALLBACK_PATH, WEB_CLIENT_ID } from './web-session.js';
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
    client_id: 'mem-ios',
    client_name: 'mem for iOS',
    application_type: 'native',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    // A private-use scheme (RFC 8252 section 7.1). Universal links would need an associated
    // domain, which a self-hosted server can't have baked into the app.
    redirect_uris: ['au.id.eftos.myles.mem:/oauth/callback'],
    token_endpoint_auth_method: 'none',
  },
  {
    // The same app and scheme as iOS, under its own ID so the grants list names the device.
    client_id: 'mem-macos',
    client_name: 'mem for Mac',
    application_type: 'native',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: ['au.id.eftos.myles.mem:/oauth/callback'],
    token_endpoint_auth_method: 'none',
  },
  {
    // The Watch can't run a browser sign-in, so the phone signs in as this client on its behalf
    // and hands the tokens over. Its own ID gives the Watch its own refresh token, rotated
    // separately from the phone's, and its own line in the grants list.
    client_id: 'mem-watchos',
    client_name: 'mem for Apple Watch',
    application_type: 'native',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: ['au.id.eftos.myles.mem:/oauth/callback'],
    token_endpoint_auth_method: 'none',
  },
];

const WEB_CLIENT_NAME = 'mem on the web';

/**
 * The web app's client. The server signs in as it on the browser's behalf, so its one redirect is
 * back to the server, which depends on where the server runs.
 */
const webClient = (publicUrl: URL): ClientMetadata => ({
  client_id: WEB_CLIENT_ID,
  client_name: WEB_CLIENT_NAME,
  application_type: 'web',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  redirect_uris: [new URL(WEB_CALLBACK_PATH, publicUrl).href],
  token_endpoint_auth_method: 'none',
});

const FIRST_PARTY_IDS = new Set([
  ...STATIC_CLIENTS.map((client) => client.client_id),
  WEB_CLIENT_ID,
]);

/** Whether a client is one of mem's own, rather than one that registered itself. */
export const isFirstParty = (clientId: string): boolean => FIRST_PARTY_IDS.has(clientId);

const normaliseName = (name: string): string => name.toLowerCase().replace(/\s+/g, ' ').trim();

const RESERVED_NAMES = new Set(
  [...STATIC_CLIENTS.map((client) => client.client_name ?? ''), WEB_CLIENT_NAME].map(normaliseName),
);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

const REGISTRABLE_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);

const isAllowedRedirect = (uri: string): boolean => {
  const url = URL.parse(uri);
  if (url === null) {
    return false;
  }
  return (
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  );
};

/**
 * Narrows what a dynamically registered client may ask for: public clients using the
 * authorization code flow, redirecting to https or loopback, and not posing as one of mem's own.
 * oidc-provider runs this only for registration requests.
 */
const validateRegistration = (
  ctx: KoaContextWithOIDC | undefined,
  key: string,
  _value: unknown,
  metadata: ClientMetadata,
): void => {
  if (ctx === undefined || key !== 'client_name') {
    return;
  }
  const refuse = (description: string) => {
    throw new errors.InvalidClientMetadata(description);
  };
  if (!(metadata.grant_types ?? []).every((grant) => REGISTRABLE_GRANT_TYPES.has(grant))) {
    refuse('only the authorization_code and refresh_token grants can be registered');
  }
  if (!(metadata.response_types ?? []).every((type) => type === 'code')) {
    refuse('only the code response type can be registered');
  }
  if (metadata.token_endpoint_auth_method !== 'none') {
    refuse('only public clients can register; set token_endpoint_auth_method to none');
  }
  if (!(metadata.redirect_uris ?? []).every(isAllowedRedirect)) {
    refuse('redirect_uris must use https, or http on a loopback address');
  }
  if (RESERVED_NAMES.has(normaliseName(metadata.client_name ?? ''))) {
    refuse('client_name is reserved for one of mem’s own apps');
  }
};

// Sessions last 14 days, so without this an app that registered itself could get a grant with one
// click on a link someone was sent. Requiring a sign-in within the same authorization makes that
// click show the sign-in page. A time window would still allow one click soon after signing in.
const signInForThirdParties = new interactionPolicy.Check(
  'third_party_reauth',
  'Apps that registered themselves need a fresh sign-in',
  (ctx) => {
    const clientId = ctx.oidc.client?.clientId;
    if (clientId === undefined || isFirstParty(clientId)) {
      return interactionPolicy.Check.NO_NEED_TO_PROMPT;
    }
    return ctx.oidc.result?.login === undefined;
  },
);

const interactionPolicyWithReauth = () => {
  const policy = interactionPolicy.base();
  policy.get('login')?.checks.add(signInForThirdParties);
  return policy;
};

/** The resource indicator, and access token audience, for the REST API. */
export const apiResource = (publicUrl: URL): string => new URL('/v1', publicUrl).href;

/**
 * The resource indicator, and access token audience, for the MCP endpoint. MCP clients ask for a
 * token for the server URL they connect to, and the endpoint takes no token issued for another.
 */
export const mcpResource = (publicUrl: URL): string => new URL('/mcp', publicUrl).href;

export type ProviderDependencies = {
  db: Kysely<Database>;
  config: ServerConfig;
};

export const createProvider = ({ db, config }: ProviderDependencies): Provider => {
  const resource = apiResource(config.publicUrl);
  const mcp = mcpResource(config.publicUrl);

  const configuration: Configuration = {
    adapter: postgresAdapter(db),
    clients: [...STATIC_CLIENTS, webClient(config.publicUrl)],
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
      policy: interactionPolicyWithReauth(),
    },
    extraClientMetadata: {
      properties: ['client_name'],
      validator: validateRegistration,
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
          if (indicator !== resource && indicator !== mcp) {
            throw new errors.InvalidTarget();
          }
          return {
            scope: (indicator === mcp ? MCP_SCOPES : API_SCOPES).join(' '),
            audience: indicator,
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
  provider.proxy = config.trustProxy > 0;
  return provider;
};
