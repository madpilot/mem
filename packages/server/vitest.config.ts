import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests start a Postgres container, which can take a while on a cold image cache.
    hookTimeout: 120_000,
  },
});
