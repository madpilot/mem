import { beforeEach, describe, expect, it } from 'vitest';
import { createMemClient, createSessionClient } from './index.js';
import type { MemClientOptions } from './index.js';

class FakeFetch {
  requests: Array<Request> = [];

  fetch: typeof fetch = (input, init) => {
    this.requests.push(new Request(input, init));
    return Promise.resolve(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  };

  lastRequest(): Request {
    const request = this.requests.at(-1);
    if (request === undefined) {
      throw new Error('No request was made');
    }
    return request;
  }
}

describe('createMemClient', () => {
  let fakeFetch: FakeFetch;
  let tokens: Array<string>;

  const options = (): MemClientOptions => ({
    baseUrl: 'https://mem.example.com',
    accessToken: () => Promise.resolve(tokens.shift() ?? 'no-token-left'),
    fetch: fakeFetch.fetch,
  });
  const subject = () => createMemClient(options());

  beforeEach(() => {
    fakeFetch = new FakeFetch();
    tokens = ['first-token', 'second-token'];
  });

  describe('when a request is made', () => {
    it('sends it to the base URL', async () => {
      await subject().GET('/v1/categories');

      expect(fakeFetch.lastRequest().url).toBe('https://mem.example.com/v1/categories');
    });

    it('sends the access token as a bearer token', async () => {
      await subject().GET('/v1/categories');

      expect(fakeFetch.lastRequest().headers.get('Authorization')).toBe('Bearer first-token');
    });

    it('returns the parsed response body', async () => {
      const { data } = await subject().GET('/v1/categories');

      expect(data).toEqual({ items: [] });
    });
  });

  describe('when the access token changes between requests', () => {
    it('uses the current token for each request', async () => {
      const client = subject();

      await client.GET('/v1/categories');
      await client.GET('/v1/categories');

      expect(fakeFetch.requests.map((request) => request.headers.get('Authorization'))).toEqual([
        'Bearer first-token',
        'Bearer second-token',
      ]);
    });
  });
});

describe('createSessionClient', () => {
  let fakeFetch: FakeFetch;

  const subject = () =>
    createSessionClient({ baseUrl: 'https://mem.example.com', fetch: fakeFetch.fetch });

  beforeEach(() => {
    fakeFetch = new FakeFetch();
  });

  describe('when a request is made', () => {
    it('sends no Authorization header, leaving the session cookie to the browser', async () => {
      await subject().GET('/v1/categories');

      expect(fakeFetch.lastRequest().headers.has('Authorization')).toBe(false);
    });

    it('sends cookies only to the same origin', async () => {
      await subject().GET('/v1/categories');

      expect(fakeFetch.lastRequest().credentials).toBe('same-origin');
    });
  });
});
