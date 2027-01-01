import createFetchClient from 'openapi-fetch';
import type { Client, Middleware } from 'openapi-fetch';
import type { components, paths } from './generated/schema.js';

/**
 * Supplies the access token for a request. It's called for every request, so a token refreshed
 * between requests is used straight away.
 */
export type AccessTokenProvider = () => Promise<string>;

/** Options for {@link createMemClient}. */
export type MemClientOptions = {
  /** The server origin, such as `https://mem.example.com`. */
  baseUrl: string;
  /** Supplies the OAuth access token sent with every request. */
  accessToken: AccessTokenProvider;
  /** Replaces the global `fetch`, for example in tests. */
  fetch?: typeof fetch;
};

/** A typed client for every operation in the mem OpenAPI document. */
export type MemClient = Client<paths>;

/** Every schema in the mem OpenAPI document, by name. */
export type Schemas = components['schemas'];

export type { components, paths };

/** Creates a client that sends a bearer token with every request. */
export const createMemClient = (options: MemClientOptions): MemClient => {
  const client = createFetchClient<paths>({
    baseUrl: options.baseUrl,
    fetch: options.fetch ?? globalThis.fetch,
  });

  const authorize: Middleware = {
    async onRequest({ request }) {
      request.headers.set('Authorization', `Bearer ${await options.accessToken()}`);
      return request;
    },
  };
  client.use(authorize);

  return client;
};

/** Options for {@link createSessionClient}. */
export type SessionClientOptions = {
  /** The server origin. The web app passes its own, since the server serves it. */
  baseUrl: string;
  /** Replaces the global `fetch`, for example in tests. */
  fetch?: typeof fetch;
};

/**
 * Creates a client for the web app, which signs in through the server's session rather than
 * holding tokens. The browser sends the session cookie itself, and only to the same origin.
 */
export const createSessionClient = (options: SessionClientOptions): MemClient =>
  createFetchClient<paths>({
    baseUrl: options.baseUrl,
    fetch: options.fetch ?? globalThis.fetch,
    credentials: 'same-origin',
  });
