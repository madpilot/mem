#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { configDir } from './config.js';
import { run } from './main.js';
import { openTokenStore } from './tokens.js';
import type { KeychainEntry } from './tokens.js';

const dir = configDir(process.env, homedir());

// Loaded on demand: on a platform with no prebuilt keyring binary the import fails, and the
// tokens go to a file instead.
const openKeychain = async (server: string): Promise<KeychainEntry> => {
  const { AsyncEntry } = await import('@napi-rs/keyring');
  return new AsyncEntry('mem', server);
};

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  output: {
    line: (text) => {
      process.stdout.write(`${text}\n`);
    },
    error: (text) => {
      process.stderr.write(`${text}\n`);
    },
  },
  fetch: globalThis.fetch,
  now: () => new Date(),
  sleep: async (ms) => {
    await setTimeout(ms);
  },
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  configDir: dir,
  openTokenStore: (server) =>
    openTokenStore(() => openKeychain(server), join(dir, `tokens-${new URL(server).host}.json`)),
});
