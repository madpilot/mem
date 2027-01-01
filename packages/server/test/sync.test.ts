import { randomUUID } from 'node:crypto';
import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { HybridClock } from '../src/sync/hlc.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';
import { FakeSyncClient } from './support/sync-client.js';

type Schemas = components['schemas'];
type Change = Schemas['Change'];
type ChangeBatch = Schemas['ChangeBatch'];
type OperationResult = Schemas['OperationResult'];
type Entity = Schemas['Operation']['entity'];
type Fields = Record<string, unknown>;

let database: TestDatabase;
let server: TestServer;
let api: ApiClient;
let device: HybridClock;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
  api = new ApiClient(
    server.app,
    (await issueTokens(server, 'tasks:read tasks:write categories:write')).accessToken,
  );
  device = new HybridClock('tester', server.clock.now);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

const uniqueName = () => `${faker.word.noun()} ${faker.string.alphanumeric(6)}`;

const operation = (entity: Entity, id: string, fields: Fields, stamp = device.tick()) => ({
  entity,
  id,
  fields,
  clocks: Object.fromEntries(Object.keys(fields).map((field) => [field, stamp])),
});

const push = (...operations: Array<ReturnType<typeof operation>>) =>
  api.call('pushChanges', { method: 'POST', url: '/v1/changes', body: { operations } });

const pushed = async (
  ...operations: Array<ReturnType<typeof operation>>
): Promise<Array<Change>> => {
  const response = await push(...operations);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<OperationResult>().changes;
};

/** The row an entity has after a push, as the change feed sends it. */
const rowOf = async (entity: Entity, id: string, fields: Fields, stamp?: string) => {
  const changes = await pushed(operation(entity, id, fields, stamp));
  const change = changes.find((candidate) => candidate.row.id === id);
  expect(change?.entity).toBe(entity);
  return change?.row;
};

const pull = (query: string) =>
  api.call('pullChanges', { method: 'GET', url: `/v1/changes?${query}` });

const latestCursor = async (): Promise<string> => {
  let cursor = '0';
  let hasMore = true;
  while (hasMore) {
    const batch = (await pull(`since=${cursor}&limit=500`)).json<ChangeBatch>();
    cursor = batch.cursor;
    hasMore = batch.hasMore;
  }
  return cursor;
};

const inboxId = async (): Promise<string> => {
  const inbox = await database.migrator
    .selectFrom('categories')
    .select('id')
    .where('isInbox', '=', true)
    .executeTakeFirstOrThrow();
  return inbox.id;
};

const newCategory = async (fields: Fields = {}): Promise<string> => {
  const id = randomUUID();
  await pushed(operation('category', id, { name: uniqueName(), ...fields }));
  return id;
};

const newTask = async (fields: Fields = {}): Promise<string> => {
  const id = randomUUID();
  await pushed(operation('task', id, { title: faker.lorem.words(3), ...fields }));
  return id;
};

const deletion = () => ({ deletedAt: server.clock.now().toISOString() });

describe('GET /v1/changes', () => {
  describe('with no cursor', () => {
    it('starts from the beginning, with the Inbox', async () => {
      const batch = (await pull('limit=500')).json<ChangeBatch>();

      expect(batch.changes).toContainEqual(
        expect.objectContaining({
          entity: 'category',
          row: expect.objectContaining({ id: await inboxId(), isInbox: true }) as unknown,
        }),
      );
    });
  });

  describe('with a cursor', () => {
    let since: string;
    let ids: Array<string>;

    beforeEach(async () => {
      since = await latestCursor();
      ids = [];
      for (let count = 0; count < 3; count += 1) {
        ids.push(await newTask());
      }
    });

    const subject = async (cursor: string) =>
      (await pull(`since=${cursor}&limit=2`)).json<ChangeBatch>();

    it('pages through the rows written after it, in order', async () => {
      const first = await subject(since);
      const second = await subject(first.cursor);

      expect(first.hasMore).toBe(true);
      expect(second.hasMore).toBe(false);
      expect([...first.changes, ...second.changes].map((change) => change.row.id)).toEqual(ids);
    });

    it('keeps the cursor when nothing is newer', async () => {
      const cursor = await latestCursor();

      expect(await subject(cursor)).toEqual({ changes: [], cursor, hasMore: false });
    });

    it('includes deleted rows', async () => {
      await pushed(operation('task', ids[0] ?? '', deletion()));

      const batch = (await pull(`since=${since}&limit=500`)).json<ChangeBatch>();

      expect(
        batch.changes.find((change) => change.row.id === ids[0])?.row.deletedAt,
      ).not.toBeNull();
    });
  });

  it('refuses a cursor it did not issue', async () => {
    expect((await pull('since=yesterday')).statusCode).toBe(400);
  });
});

describe('POST /v1/changes', () => {
  describe('an operation on a new ID', () => {
    it('creates a task in the Inbox with the default priority', async () => {
      const id = randomUUID();

      const row = await rowOf('task', id, { title: 'Buy milk' });

      expect(row).toMatchObject({ title: 'Buy milk', categoryId: await inboxId(), priority: 3 });
    });

    it('refuses a task with no title', async () => {
      expect((await push(operation('task', randomUUID(), { priority: 2 }))).statusCode).toBe(400);
    });

    it('returns a cursor no later than the change feed', async () => {
      const response = await push(operation('task', randomUUID(), { title: 'Call Sam' }));

      expect(response.json<OperationResult>().cursor).toBe(await latestCursor());
    });
  });

  describe('stamps', () => {
    it('refuses a field with no stamp', async () => {
      const response = await push({
        entity: 'task',
        id: randomUUID(),
        fields: { title: 'Buy milk' },
        clocks: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it('refuses a stamp far ahead of the server clock', async () => {
      const future = new HybridClock(
        'ahead',
        () => new Date(server.clock.now().getTime() + 5 * 60_000),
      );

      const response = await push(
        operation('task', randomUUID(), { title: 'Buy milk' }, future.tick()),
      );

      expect(response.statusCode).toBe(400);
    });
  });

  describe('an operation on an existing row', () => {
    let id: string;
    let older: string;

    beforeEach(async () => {
      older = device.tick();
      id = await newTask({ title: 'First', priority: 3 });
    });

    it('drops a field stamped before the stored one', async () => {
      const row = await rowOf('task', id, { title: 'Stale' }, older);

      expect(row).toMatchObject({ title: 'First' });
    });

    it('keeps the newer write of each field', async () => {
      await pushed(operation('task', id, { title: 'Second' }));
      const row = await rowOf('task', id, { priority: 1 }, older);

      expect(row).toMatchObject({ title: 'Second', priority: 3 });
    });

    it('changes nothing when an operation is retried', async () => {
      const retry = operation('task', id, { title: 'Second' });
      const first = await pushed(retry);
      const second = await pushed(retry);

      expect(second).toEqual(first);
    });
  });

  describe('a deleted row', () => {
    it('ignores later writes, because delete wins', async () => {
      const id = await newTask({ title: 'Gone' });
      await pushed(operation('task', id, deletion()));

      const row = await rowOf('task', id, { title: 'Back again' });

      expect(row).toMatchObject({ title: 'Gone' });
      expect(row?.deletedAt).not.toBeNull();
    });

    it('deletes the alarms of a deleted task', async () => {
      const taskId = await newTask();
      const alarmId = randomUUID();
      await pushed(
        operation('alarm', alarmId, {
          taskId,
          kind: 'absolute',
          at: { kind: 'instant', instant: '2027-01-04T09:00:00.000Z' },
        }),
      );

      const changes = await pushed(operation('task', taskId, deletion()));

      expect(changes.map((change) => change.row.id)).toContain(taskId);
      const alarm = await database.migrator
        .selectFrom('alarms')
        .select('deletedAt')
        .where('id', '=', alarmId)
        .executeTakeFirstOrThrow();
      expect(alarm.deletedAt).not.toBeNull();
    });
  });

  describe('categories', () => {
    it('renames a new category whose name is taken, and keeps the first one', async () => {
      const name = uniqueName();
      const first = await newCategory({ name });
      const sent = device.tick();

      const row = await rowOf('category', randomUUID(), { name: name.toUpperCase() }, sent);

      expect(row).toMatchObject({ name: `${name.toUpperCase()} (2)` });
      expect((row?.fieldClocks.name ?? '') > sent).toBe(true);
      const kept = await database.migrator
        .selectFrom('categories')
        .select('name')
        .where('id', '=', first)
        .executeTakeFirstOrThrow();
      expect(kept.name).toBe(name);
    });

    it('refuses a move that makes a cycle and re-stamps the parent', async () => {
      const parent = await newCategory();
      const child = await newCategory({ parentId: parent });
      const sent = device.tick();

      const row = await rowOf('category', parent, { parentId: child }, sent);

      expect(row).toMatchObject({ parentId: null });
      expect((row?.fieldClocks.parentId ?? '') > sent).toBe(true);
    });

    it('moves a category up to the nearest live ancestor when its parent was deleted', async () => {
      const grandparent = await newCategory();
      const parent = await newCategory({ parentId: grandparent });
      await pushed(operation('category', parent, deletion()));

      const row = await rowOf('category', randomUUID(), { name: uniqueName(), parentId: parent });

      expect(row).toMatchObject({ parentId: grandparent });
    });

    it('moves a top-level category to the top level when its parent was deleted', async () => {
      const parent = await newCategory();
      await pushed(operation('category', parent, deletion()));

      const row = await rowOf('category', randomUUID(), { name: uniqueName(), parentId: parent });

      expect(row).toMatchObject({ parentId: null });
    });

    it('deletes a category with tasks and children, and sends where they went', async () => {
      const parent = await newCategory();
      const categoryId = await newCategory({ parentId: parent });
      const child = await newCategory({ parentId: categoryId });
      const task = await newTask({ categoryId });

      const changes = await pushed(operation('category', categoryId, deletion()));

      const rowFor = (id: string) => changes.find((change) => change.row.id === id)?.row;
      expect(rowFor(categoryId)?.deletedAt).not.toBeNull();
      expect(rowFor(child)).toMatchObject({ parentId: parent });
      expect(rowFor(task)).toMatchObject({ categoryId: parent });
    });

    it('keeps the Inbox', async () => {
      const row = await rowOf('category', await inboxId(), deletion());

      expect(row?.deletedAt).toBeNull();
    });

    it('archives a category and brings it back', async () => {
      const categoryId = await newCategory();
      const archivedAt = '2027-01-01T09:00:00.000Z';

      const archived = await rowOf('category', categoryId, { archivedAt });
      const restored = await rowOf('category', categoryId, { archivedAt: null });

      expect(archived).toMatchObject({ archivedAt });
      expect(restored).toMatchObject({ archivedAt: null });
    });

    it('keeps the Inbox unarchived, and re-stamps it', async () => {
      const sent = device.tick();

      const row = await rowOf(
        'category',
        await inboxId(),
        { archivedAt: '2027-01-01T09:00:00.000Z' },
        sent,
      );

      expect(row).toMatchObject({ archivedAt: null });
      expect((row?.fieldClocks.archivedAt ?? '') > sent).toBe(true);
    });

    it('refuses an unknown parent', async () => {
      const response = await push(
        operation('category', randomUUID(), { name: uniqueName(), parentId: randomUUID() }),
      );

      expect(response.statusCode).toBe(400);
    });
  });

  describe('tasks', () => {
    it('moves a task written into a deleted top-level category to the Inbox', async () => {
      const categoryId = await newCategory();
      await pushed(operation('category', categoryId, deletion()));

      const row = await rowOf('task', randomUUID(), { title: 'Orphan', categoryId });

      expect(row).toMatchObject({ categoryId: await inboxId() });
    });

    it("moves a task written into a deleted child category to that category's parent", async () => {
      const parent = await newCategory();
      const categoryId = await newCategory({ parentId: parent });
      await pushed(operation('category', categoryId, deletion()));

      const row = await rowOf('task', randomUUID(), { title: 'Orphan', categoryId });

      expect(row).toMatchObject({ categoryId: parent });
    });

    it('parses raw input captured where the parser could not run', async () => {
      const categoryId = await newCategory({ name: 'Errands' });

      const row = await rowOf('task', randomUUID(), {
        rawInput: 'Buy milk #Errands !!1',
        inputAt: '2026-12-31T00:00:00.000Z',
        inputTz: 'Australia/Melbourne',
        needsParse: true,
      });

      expect(row).toMatchObject({ title: 'Buy milk', priority: 1, categoryId });
    });

    it('keeps the do date the device set when the text names none', async () => {
      const row = await rowOf('task', randomUUID(), {
        rawInput: 'Call Sam',
        inputAt: '2026-12-31T00:00:00.000Z',
        inputTz: 'Australia/Melbourne',
        needsParse: true,
        doDate: { kind: 'floatingDate', date: '2026-12-31' },
      });

      expect(row).toMatchObject({
        title: 'Call Sam',
        doDate: { kind: 'floatingDate', date: '2026-12-31' },
      });
    });

    it('lets a date in the text replace the one the device set', async () => {
      const row = await rowOf('task', randomUUID(), {
        rawInput: 'Call Sam tomorrow',
        inputAt: '2026-12-31T00:00:00.000Z',
        inputTz: 'Australia/Melbourne',
        needsParse: true,
        doDate: { kind: 'floatingDate', date: '2026-12-31' },
      });

      expect(row).toMatchObject({ doDate: { kind: 'floatingDate', date: '2027-01-01' } });
    });

    it('refuses a parse request with no time zone', async () => {
      const response = await push(
        operation('task', randomUUID(), { rawInput: 'Buy milk', needsParse: true }),
      );

      expect(response.statusCode).toBe(400);
    });
  });

  describe('sub-tasks', () => {
    const taskRow = (id: string) =>
      database.migrator
        .selectFrom('tasks')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();

    it("puts a sub-task in its parent's category, after its siblings", async () => {
      const categoryId = await newCategory();
      const parent = await newTask({ categoryId });
      const first = await newTask({ parentTaskId: parent });

      const second = randomUUID();
      const row = await rowOf('task', second, { title: 'Second', parentTaskId: parent });

      expect(row).toMatchObject({ parentTaskId: parent, categoryId });
      expect((await taskRow(second)).position > (await taskRow(first)).position).toBe(true);
    });

    it('moves sub-tasks with their parent', async () => {
      const parent = await newTask();
      const child = await newTask({ parentTaskId: parent });
      const categoryId = await newCategory();

      const changes = await pushed(operation('task', parent, { categoryId }));

      expect(changes.map((change) => change.row.id)).toContain(child);
      expect((await taskRow(child)).categoryId).toBe(categoryId);
    });

    it("keeps a sub-task moved on its own in its parent's category", async () => {
      const parent = await newTask();
      const child = await newTask({ parentTaskId: parent });
      const sent = device.tick();

      const row = await rowOf('task', child, { categoryId: await newCategory() }, sent);

      expect(row).toMatchObject({ categoryId: await inboxId() });
      expect((row?.fieldClocks.categoryId ?? '') > sent).toBe(true);
    });

    it('deletes sub-tasks and their alarms with their parent', async () => {
      const parent = await newTask();
      const child = await newTask({ parentTaskId: parent });
      const alarm = randomUUID();
      await pushed(
        operation('alarm', alarm, {
          taskId: child,
          kind: 'absolute',
          at: { kind: 'instant', instant: '2027-01-04T09:00:00.000Z' },
        }),
      );

      await pushed(operation('task', parent, deletion()));

      expect((await taskRow(child)).deletedAt).not.toBeNull();
      const alarmRow = await database.migrator
        .selectFrom('alarms')
        .select('deletedAt')
        .where('id', '=', alarm)
        .executeTakeFirstOrThrow();
      expect(alarmRow.deletedAt).not.toBeNull();
    });

    it('keeps a task at the top level when its parent was deleted', async () => {
      const parent = await newTask();
      await pushed(operation('task', parent, deletion()));

      const row = await rowOf('task', randomUUID(), { title: 'Late', parentTaskId: parent });

      expect(row).toMatchObject({ parentTaskId: null });
    });

    it('refuses to nest two levels, keeping the task where it was', async () => {
      const parent = await newTask();
      const child = await newTask({ parentTaskId: parent });
      const other = await newTask();
      const sent = device.tick();

      const nested = await rowOf('task', other, { parentTaskId: child }, sent);
      const parentMoved = await rowOf('task', parent, { parentTaskId: other });

      expect(nested).toMatchObject({ parentTaskId: null });
      expect((nested?.fieldClocks.parentTaskId ?? '') > sent).toBe(true);
      expect(parentMoved).toMatchObject({ parentTaskId: null });
    });

    it('refuses an unknown parent', async () => {
      const response = await push(
        operation('task', randomUUID(), { title: 'Lost', parentTaskId: randomUUID() }),
      );

      expect(response.statusCode).toBe(400);
    });
  });

  describe('alarms', () => {
    const at = { kind: 'instant', instant: '2027-01-04T09:00:00.000Z' };

    it('stores an alarm on a deleted task as deleted', async () => {
      const taskId = await newTask();
      await pushed(operation('task', taskId, deletion()));

      const row = await rowOf('alarm', randomUUID(), { taskId, kind: 'absolute', at });

      expect(row?.deletedAt).not.toBeNull();
    });

    it('refuses a change to the trigger', async () => {
      const taskId = await newTask();
      const id = randomUUID();
      await pushed(operation('alarm', id, { taskId, kind: 'absolute', at }));

      const response = await push(
        operation('alarm', id, { at: { kind: 'instant', instant: '2027-01-05T09:00:00.000Z' } }),
      );

      expect(response.statusCode).toBe(400);
    });

    it('accepts the same trigger written another way', async () => {
      const taskId = await newTask();
      const id = randomUUID();
      await pushed(operation('alarm', id, { taskId, kind: 'absolute', at }));

      const response = await push(
        operation('alarm', id, {
          at: { kind: 'instant', instant: '2027-01-04T20:00:00+11:00' },
          isPriority: true,
        }),
      );

      expect(response.statusCode).toBe(200);
    });

    it('refuses fields from another kind', async () => {
      const response = await push(
        operation('alarm', randomUUID(), {
          taskId: await newTask(),
          kind: 'absolute',
          at,
          trigger: 'arrive',
        }),
      );

      expect(response.statusCode).toBe(400);
    });
  });

  describe('without categories:write', () => {
    let narrow: ApiClient;

    beforeEach(async () => {
      narrow = new ApiClient(
        server.app,
        (await issueTokens(server, 'tasks:read tasks:write')).accessToken,
      );
    });

    const subject = (entity: Entity, fields: Fields) =>
      narrow.call('pushChanges', {
        method: 'POST',
        url: '/v1/changes',
        body: { operations: [operation(entity, randomUUID(), fields)] },
      });

    it('refuses a category change', async () => {
      expect((await subject('category', { name: uniqueName() })).statusCode).toBe(403);
    });

    it('accepts a task change', async () => {
      expect((await subject('task', { title: 'Buy milk' })).statusCode).toBe(200);
    });
  });
});

describe('two devices', () => {
  let phone: FakeSyncClient;
  let watch: FakeSyncClient;
  let taskId: string;

  beforeEach(async () => {
    phone = new FakeSyncClient(api, 'phone', server.clock.now);
    watch = new FakeSyncClient(api, 'watch', server.clock.now);
    taskId = randomUUID();
    phone.write('task', taskId, { title: 'Pack', priority: 3 });
    await phone.sync();
    await watch.sync();
  });

  describe('editing different fields offline', () => {
    beforeEach(async () => {
      phone.write('task', taskId, { title: 'Pack the car' });
      server.clock.advance(1);
      watch.write('task', taskId, { priority: 1 });
      await watch.sync();
      await phone.sync();
      await watch.pull();
    });

    it('keeps both edits on both devices', () => {
      expect(phone.row('task', taskId)).toMatchObject({ title: 'Pack the car', priority: 1 });
      expect(watch.snapshot()).toEqual(phone.snapshot());
    });
  });

  describe('editing the same field offline', () => {
    beforeEach(async () => {
      phone.write('task', taskId, { title: 'Pack the car' });
      server.clock.advance(1);
      watch.write('task', taskId, { title: 'Pack the bags' });
      await watch.sync();
      await phone.sync();
      await watch.pull();
    });

    it('settles on the later edit, whichever pushed first', () => {
      expect(phone.row('task', taskId)).toMatchObject({ title: 'Pack the bags' });
      expect(watch.snapshot()).toEqual(phone.snapshot());
    });
  });

  describe('deleting while the other edits', () => {
    beforeEach(async () => {
      phone.write('task', taskId, { deletedAt: server.clock.now().toISOString() });
      server.clock.advance(1);
      watch.write('task', taskId, { title: 'Pack the car' });
      await phone.sync();
      await watch.sync();
      await phone.pull();
    });

    it('leaves the task deleted on both devices', () => {
      expect(watch.row('task', taskId)?.deletedAt).not.toBeNull();
      expect(watch.snapshot()).toEqual(phone.snapshot());
    });
  });
});
