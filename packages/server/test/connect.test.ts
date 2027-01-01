import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/connect.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';

let database: TestDatabase;

beforeAll(async () => {
  database = await startDatabase();
});

afterAll(async () => {
  await database.stop();
});

type Backend = {
  pid: number;
};

describe('createDatabase', () => {
  describe('when an idle connection drops', () => {
    it('reports it, and the next query gets a fresh connection', async () => {
      const errors: Array<Error> = [];
      const db = createDatabase(database.appConfig, (error) => {
        errors.push(error);
      });
      const backend = async () =>
        (await sql<Backend>`select pg_backend_pid() as pid`.execute(db)).rows[0]?.pid;
      const dropped = await backend();

      await sql`select pg_terminate_backend(${dropped})`.execute(database.app);
      await expect.poll(() => errors.length).toBe(1);

      expect(await backend()).not.toBe(dropped);
      await db.destroy();
    });
  });
});
