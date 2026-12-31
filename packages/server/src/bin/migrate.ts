import { readFileSync } from 'node:fs';
import { loadDatabaseConfig } from '../db/config.js';
import { createDatabase } from '../db/connect.js';
import { migrateToLatest } from '../db/migrate.js';

const db = createDatabase(
  loadDatabaseConfig(process.env, (path) => readFileSync(path, 'utf8').trim()),
);

try {
  const results = await migrateToLatest(db);
  for (const result of results) {
    console.log(`${result.status}: ${result.migrationName}`);
  }
  if (results.length === 0) {
    console.log('Already up to date');
  }
} finally {
  await db.destroy();
}
