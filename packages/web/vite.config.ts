import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Where `pnpm --filter @mem/server dev` listens. In development the server's MEM_PUBLIC_URL is this
// dev server's URL, so sign-in redirects come back here and the server sees its own origin.
const SERVER = process.env.MEM_DEV_SERVER ?? 'http://localhost:3000';

// Everything the server answers itself. The rest is the app, with its routes handled in the
// browser.
const SERVER_PATHS = [
  '/v1',
  '/auth',
  '/oauth',
  '/interaction',
  '/.well-known',
  '/assets',
  '/healthz',
];

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    // Not Vite's default of `assets`: the server already serves its sign-in pages' CSS and script
    // from /assets.
    assetsDir: 'app',
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(
      SERVER_PATHS.map((path) => [path, { target: SERVER, ws: path === '/v1', xfwd: true }]),
    ),
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
  },
});
