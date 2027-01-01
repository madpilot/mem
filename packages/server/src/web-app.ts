import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Where Vite puts the hashed bundles. Not `/assets`, which the sign-in pages already use. */
const BUNDLE_PREFIX = '/app/';

// Paths the server owns. An unknown path under one is a 404, not the web app, so a mistyped API
// call gets an error rather than a page of HTML.
const SERVER_PREFIXES = [
  '/v1/',
  '/auth/',
  '/oauth/',
  '/interaction/',
  '/.well-known/',
  '/assets/',
  BUNDLE_PREFIX,
];
const SERVER_PATHS = ['/v1', '/healthz'];

// The build's own files at its root: icons and the manifest a browser installs the app from. Only
// these types are served, so a stray file in the build folder isn't.
const ROOT_FILE_TYPES: Record<string, string> = {
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

// Their names don't change with their contents, unlike the bundles', so a release's new icon
// reaches a browser within a day.
const ROOT_FILE_CACHE = 'public, max-age=86400';

type RootFile = {
  path: string;
  type: string;
  body: Buffer;
};

const rootFilesIn = async (root: string): Promise<Array<RootFile>> => {
  const entries = await readdir(root, { withFileTypes: true });
  const files: Array<RootFile> = [];
  for (const entry of entries) {
    const type = ROOT_FILE_TYPES[extname(entry.name)];
    if (entry.isFile() && type !== undefined) {
      files.push({ path: `/${entry.name}`, type, body: await readFile(join(root, entry.name)) });
    }
  }
  return files;
};

const isWebAppPath = (path: string): boolean => {
  if (SERVER_PATHS.includes(path) || SERVER_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return false;
  }
  // A request for a file, such as /favicon.ico, isn't a page of the app.
  const lastSegment = path.slice(path.lastIndexOf('/') + 1);
  return !lastSegment.includes('.');
};

/**
 * Serves the built web app from `root`: its bundles under `/app/`, its icons and manifest at the
 * root, and its page for every other path the server doesn't own, so the app's own router can open
 * a link to any list.
 *
 * Returns false, and serves nothing, when the app hasn't been built.
 */
export const registerWebApp = async (app: FastifyInstance, root: string): Promise<boolean> => {
  let page: Buffer;
  try {
    page = await readFile(join(root, 'index.html'));
  } catch {
    return false;
  }

  await app.register(fastifyStatic, {
    root: join(root, 'app'),
    prefix: BUNDLE_PREFIX,
    // The file names carry a hash of their contents, so a name never changes what it serves.
    maxAge: '365d',
    immutable: true,
    index: false,
    // Only what the build wrote at startup is served, so nothing added to the folder later is.
    wildcard: false,
  });

  for (const file of await rootFilesIn(root)) {
    app.get(file.path, (_request, reply) =>
      reply.type(file.type).header('Cache-Control', ROOT_FILE_CACHE).send(file.body),
    );
  }

  app.get('/*', (request, reply) => {
    const path = request.url.split('?', 1)[0] ?? request.url;
    if (!isWebAppPath(path)) {
      reply.callNotFound();
      return reply;
    }
    // Revalidated every time, so a new release's bundles are picked up on the next load.
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(page);
  });
  return true;
};
