import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../app.js';
import { loadServerConfig } from '../config.js';
import { connectionConfig, createDatabase } from '../db/connect.js';
import { schedulePurge } from '../maintenance/schedule.js';
import { Http2ApnsTransport } from '../push/apns.js';
import { SyncPusher } from '../push/pusher.js';
import { PostgresChangeListener } from '../sync/change-listener.js';

/** The web app's build folder, from the `@mem/web` dependency. It may not have been built. */
const webAppRoot = (): string | undefined => {
  try {
    return dirname(fileURLToPath(import.meta.resolve('@mem/web/dist/index.html')));
  } catch {
    return undefined;
  }
};

const config = loadServerConfig(process.env, (path) => readFileSync(path, 'utf8').trim());
// The app's logger doesn't exist until the app does, and the app needs the pool and listener first.
const db = createDatabase(config.database, (error) => {
  app.log.warn({ err: error }, 'an idle database connection dropped');
});
const changes = new PostgresChangeListener(connectionConfig(config.database), (error, message) => {
  app.log.error({ err: error }, message);
});
const { app } = await buildApp({
  db,
  config,
  changes,
  logger: true,
  webRoot: webAppRoot(),
});
const apns =
  config.apns === undefined ? undefined : new Http2ApnsTransport(config.apns, () => new Date());
if (apns !== undefined) {
  const pusher = new SyncPusher(
    db,
    apns,
    () => new Date(),
    (error, message) => {
      app.log.warn({ err: error }, message);
    },
  );
  changes.subscribeAll((userId) => {
    void pusher.notify(userId);
  });
} else {
  app.log.info('MEM_APNS_KEY_FILE is not set, so no silent pushes will be sent');
}
await changes.start();
const stopPurge = schedulePurge(db, () => new Date(), {
  done: (result) => {
    app.log.info(result, 'purged expired rows');
  },
  failed: (error) => {
    app.log.error({ err: error }, 'purge failed');
  },
});

const shutdown = async () => {
  stopPurge();
  await app.close();
  await changes.stop();
  apns?.close();
  await db.destroy();
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());

await app.listen({ host: config.host, port: config.port });
