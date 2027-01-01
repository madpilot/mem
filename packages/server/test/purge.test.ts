import { faker } from '@faker-js/faker';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { purgeExpired } from '../src/maintenance/purge.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Task = components['schemas']['Task'];
type Category = components['schemas']['Category'];
type Alarm = components['schemas']['Alarm'];
type ChangeBatch = components['schemas']['ChangeBatch'];
type SyncedTable = 'tasks' | 'categories' | 'alarms';

let database: TestDatabase;
let server: TestServer;
let api: ApiClient;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
  api = new ApiClient(
    server.app,
    (await issueTokens(server, 'tasks:read tasks:write categories:write')).accessToken,
  );
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

const createTask = async (body: Record<string, unknown> = {}): Promise<Task> =>
  (
    await api.call('createTask', {
      method: 'POST',
      url: '/v1/tasks',
      body: { title: faker.lorem.words(3), ...body },
    })
  ).json<Task>();

const deleteTask = (id: string) =>
  api.call('deleteTask', { method: 'DELETE', url: `/v1/tasks/${id}` });

const createCategory = async (): Promise<Category> =>
  (
    await api.call('createCategory', {
      method: 'POST',
      url: '/v1/categories',
      body: { name: `${faker.word.noun()} ${faker.string.alphanumeric(6)}` },
    })
  ).json<Category>();

/** Moves a tombstone's delete back in time. The write gives it a new seq, as any update does. */
const deletedDaysAgo = async (table: SyncedTable, id: string, days: number): Promise<string> => {
  const { rows } = await sql<{ seq: string }>`
    UPDATE ${sql.table(table)} SET deleted_at = now() - make_interval(days => ${days})
    WHERE id = ${id} RETURNING seq
  `.execute(database.migrator);
  return rows[0]?.seq ?? '';
};

const exists = async (table: SyncedTable, id: string): Promise<boolean> => {
  const { rows } = await sql<{ found: boolean }>`
    SELECT EXISTS (SELECT 1 FROM ${sql.table(table)} WHERE id = ${id}) AS found
  `.execute(database.migrator);
  return rows[0]?.found ?? false;
};

const subject = () => purgeExpired(database.app, new Date());

describe('purgeExpired', () => {
  describe('a task deleted more than 30 days ago', () => {
    let task: Task;

    beforeEach(async () => {
      task = await createTask();
      await deleteTask(task.id);
      await deletedDaysAgo('tasks', task.id, 31);
    });

    it('removes it', async () => {
      await subject();

      expect(await exists('tasks', task.id)).toBe(false);
    });
  });

  describe('a task deleted less than 30 days ago', () => {
    it('keeps it', async () => {
      const task = await createTask();
      await deleteTask(task.id);
      await deletedDaysAgo('tasks', task.id, 29);

      await subject();

      expect(await exists('tasks', task.id)).toBe(true);
    });
  });

  describe('a live task', () => {
    it('keeps it', async () => {
      const task = await createTask();

      await subject();

      expect(await exists('tasks', task.id)).toBe(true);
    });
  });

  describe('an old tombstone something still refers to', () => {
    it('keeps a task until its alarm is purged too', async () => {
      const task = await createTask();
      const alarm = (
        await api.call('createAlarm', {
          method: 'POST',
          url: `/v1/tasks/${task.id}/alarms`,
          body: { kind: 'absolute', at: { kind: 'instant', instant: '2027-01-04T09:00:00.000Z' } },
        })
      ).json<Alarm>();
      await deleteTask(task.id);
      await deletedDaysAgo('tasks', task.id, 40);
      await deletedDaysAgo('alarms', alarm.id, 10);

      await subject();

      expect(await exists('tasks', task.id)).toBe(true);
    });

    it('keeps a category that a completed task is still in', async () => {
      const category = await createCategory();
      const task = await createTask({ categoryId: category.id });
      await api.call('completeTask', { method: 'POST', url: `/v1/tasks/${task.id}/complete` });
      await api.call('deleteCategory', { method: 'DELETE', url: `/v1/categories/${category.id}` });
      await deletedDaysAgo('categories', category.id, 40);

      await subject();

      expect(await exists('categories', category.id)).toBe(true);
    });
  });

  describe('expired sign-in records', () => {
    it('removes expired OAuth payloads and keeps current ones', async () => {
      const expired = faker.string.alphanumeric(20);
      const current = faker.string.alphanumeric(20);
      await database.migrator
        .insertInto('oidcPayloads')
        .values([
          { id: expired, type: 'Session', payload: '{}', expiresAt: new Date(Date.now() - 1000) },
          { id: current, type: 'Session', payload: '{}', expiresAt: new Date(Date.now() + 60_000) },
        ])
        .execute();

      await subject();

      const left = await database.migrator
        .selectFrom('oidcPayloads')
        .select('id')
        .where('id', 'in', [expired, current])
        .execute();
      expect(left).toEqual([{ id: current }]);
    });
  });
});

describe('pulling after a purge', () => {
  let purgedSeq: bigint;

  beforeEach(async () => {
    const task = await createTask();
    await deleteTask(task.id);
    purgedSeq = BigInt(await deletedDaysAgo('tasks', task.id, 31));
    await createTask();
    await subject();
  });

  const pull = (since: bigint) =>
    api.call('pullChanges', { method: 'GET', url: `/v1/changes?since=${since.toString()}` });

  it('answers 410 to a cursor from before the purged delete', async () => {
    expect((await pull(purgedSeq - 1n)).statusCode).toBe(410);
  });

  it('answers a cursor that already saw the delete', async () => {
    expect((await pull(purgedSeq)).statusCode).toBe(200);
  });

  it('answers a full resync from 0', async () => {
    const response = await pull(0n);

    expect(response.statusCode).toBe(200);
    expect(response.json<ChangeBatch>().changes.length).toBeGreaterThan(0);
  });
});
