import { readFileSync } from 'node:fs';
import { buildApp } from '../app.js';
import { loadServerConfig } from '../config.js';
import { connectionConfig, createDatabase } from '../db/connect.js';
import { schedulePurge } from '../maintenance/schedule.js';
import { PostgresChangeListener } from '../sync/change-listener.js';

const config = loadServerConfig(process.env, (path) => readFileSync(path, 'utf8').trim());
const db = createDatabase(config.database);
// The app's logger doesn't exist until the app does, and the app needs the listener first.
const changes = new PostgresChangeListener(connectionConfig(config.database), (error, message) => {
  app.log.error({ err: error }, message);
});
const { app } = await buildApp({ db, config, changes, logger: true });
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
  await db.destroy();
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());

await app.listen({ host: config.host, port: config.port });
