import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

const PAGE =
  '<!doctype html><title>mem</title><script type="module" src="/app/index-abc.js"></script>';
const BUNDLE = 'console.log("mem");';
const MANIFEST = '{"name":"mem"}';

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mem-web-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const get = (server: TestServer, url: string) => server.app.inject({ method: 'GET', url });

describe('the web app', () => {
  describe('when it has been built', () => {
    let database: TestDatabase;
    let server: TestServer;

    beforeAll(async () => {
      database = await startDatabase();
      const built = join(root, 'built');
      await mkdir(join(built, 'app'), { recursive: true });
      await writeFile(join(built, 'index.html'), PAGE);
      await writeFile(join(built, 'app', 'index-abc.js'), BUNDLE);
      await writeFile(join(built, 'manifest.webmanifest'), MANIFEST);
      await writeFile(join(built, 'icon-192.png'), 'png');
      await writeFile(join(built, 'notes.txt'), 'private');
      server = await startServer(database, undefined, undefined, built);
    });

    afterAll(async () => {
      await server.app.close();
      await database.stop();
    });

    it('serves its page at the root', async () => {
      const response = await get(server, '/');

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(response.body).toBe(PAGE);
    });

    it('serves its page for a link into the app, so the app can route it', async () => {
      const response = await get(server, '/categories/7b3f?from=share');

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe(PAGE);
    });

    it('asks browsers to revalidate the page', async () => {
      const response = await get(server, '/today');

      expect(response.headers['cache-control']).toBe('no-cache');
    });

    it('sends the security headers with the page', async () => {
      const response = await get(server, '/today');

      expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    });

    it('lets only its own pages ask for the browser’s location', async () => {
      const response = await get(server, '/today');

      expect(response.headers['permissions-policy']).toContain('geolocation=(self)');
    });

    it('serves bundles for a year, since their names change with their contents', async () => {
      const response = await get(server, '/app/index-abc.js');

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe(BUNDLE);
      expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    });

    it('answers 404 for a bundle that does not exist', async () => {
      const response = await get(server, '/app/index-old.js');

      expect(response.statusCode).toBe(404);
    });

    it('answers 404 for an unknown API path rather than the page', async () => {
      const response = await get(server, '/v1/nothing-here');

      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/json');
    });

    it('serves the manifest a browser installs it from', async () => {
      const response = await get(server, '/manifest.webmanifest');

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/manifest+json');
      expect(response.body).toBe(MANIFEST);
    });

    it('serves its icons for a day, since their names stay the same', async () => {
      const response = await get(server, '/icon-192.png');

      expect(response.headers['content-type']).toBe('image/png');
      expect(response.headers['cache-control']).toBe('public, max-age=86400');
    });

    it('answers 404 for a file at its root that isn’t an icon or the manifest', async () => {
      const response = await get(server, '/notes.txt');

      expect(response.statusCode).toBe(404);
    });

    it('answers 404 for a file that is not part of the app', async () => {
      const response = await get(server, '/favicon.ico');

      expect(response.statusCode).toBe(404);
    });

    it('still serves the API', async () => {
      const response = await get(server, '/healthz');

      expect(response.json()).toEqual({ status: 'ok' });
    });
  });

  describe('when it has not been built', () => {
    let database: TestDatabase;
    let server: TestServer;

    beforeAll(async () => {
      database = await startDatabase();
      server = await startServer(database, undefined, undefined, join(root, 'missing'));
    });

    afterAll(async () => {
      await server.app.close();
      await database.stop();
    });

    it('starts and serves the API', async () => {
      const response = await get(server, '/healthz');

      expect(response.statusCode).toBe(200);
    });

    it('answers 404 at the root', async () => {
      const response = await get(server, '/');

      expect(response.statusCode).toBe(404);
    });
  });
});
