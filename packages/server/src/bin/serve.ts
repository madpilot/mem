import { readFileSync } from 'node:fs';
import { buildApp } from '../app.js';
import { loadServerConfig } from '../config.js';
import { createDatabase } from '../db/connect.js';

const config = loadServerConfig(process.env, (path) => readFileSync(path, 'utf8').trim());
const db = createDatabase(config.database);
const { app } = await buildApp({ db, config, logger: true });

const shutdown = async () => {
  await app.close();
  await db.destroy();
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());

await app.listen({ host: config.host, port: config.port });
