import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { AlarmKind } from '../src/db/schema.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Task = components['schemas']['Task'];
type TaskPage = components['schemas']['TaskPage'];
type TodayList = components['schemas']['TodayList'];
type Category = components['schemas']['Category'];

// 01:00 on 1 January in Melbourne, which is still 31 December in UTC.
const NOW = new Date('2026-12-31T14:00:00.000Z');
const MELBOURNE = 'Australia/Melbourne';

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

beforeEach(async () => {
  server.clock.set(NOW);
  await database.migrator.deleteFrom('alarms').execute();
  await database.migrator.deleteFrom('tasks').execute();
  await database.migrator.updateTable('categories').set({ parentId: null }).execute();
  await database.migrator.deleteFrom('categories').where('isInbox', '=', false).execute();
});

const create = (body: Record<string, unknown>) =>
  api.call('createTask', { method: 'POST', url: '/v1/tasks', body });

const createTask = async (body: Record<string, unknown> = {}): Promise<Task> =>
  (await create({ title: faker.lorem.words(3), ...body })).json<Task>();

const createCategory = async (body: Record<string, unknown>): Promise<Category> =>
  (
    await api.call('createCategory', { method: 'POST', url: '/v1/categories', body })
  ).json<Category>();

const archive = (category: Category) =>
  api.call('updateCategory', {
    method: 'PATCH',
    url: `/v1/categories/${category.id}`,
    body: { archivedAt: NOW.toISOString() },
  });

const get = (ref: string) => api.call('getTask', { method: 'GET', url: `/v1/tasks/${ref}` });

const update = (ref: string, body: Record<string, unknown>) =>
  api.call('updateTask', { method: 'PATCH', url: `/v1/tasks/${ref}`, body });

const complete = (ref: string) =>
  api.call('completeTask', { method: 'POST', url: `/v1/tasks/${ref}/complete` });

const reopen = (ref: string) =>
  api.call('reopenTask', { method: 'POST', url: `/v1/tasks/${ref}/reopen` });

const remove = (ref: string) =>
  api.call('deleteTask', { method: 'DELETE', url: `/v1/tasks/${ref}` });

const today = async (tz = MELBOURNE) =>
  (
    await api.call('getToday', {
      method: 'GET',
      url: `/v1/today?tz=${encodeURIComponent(tz)}`,
    })
  ).json<TodayList>();

const list = async (query = '') =>
  (await api.call('listTasks', { method: 'GET', url: `/v1/tasks${query}` })).json<TaskPage>();

const floating = (date: string) => ({ kind: 'floatingDate', date });

describe('creating a task from structured fields', () => {
  it('fills in the defaults', async () => {
    const response = await create({ title: 'Buy line' });
    const [inbox] = (
      await api.call('listCategories', { method: 'GET', url: '/v1/categories' })
    ).json<{ items: Array<Category> }>().items;

    expect(response.statusCode).toBe(201);
    expect(response.json<Task>()).toMatchObject({
      title: 'Buy line',
      categoryId: inbox?.id,
      priority: 3,
      notes: null,
      doDate: null,
      deadline: null,
      completedAt: null,
      recurrenceRule: null,
      recurrenceBasis: null,
      needsParse: false,
      alarms: [],
    });
  });

  it('puts it after the others in its category and priority', async () => {
    const first = await createTask({ priority: 2 });
    const second = await createTask({ priority: 2 });

    expect(second.position > first.position).toBe(true);
  });

  it('keeps each shape of do date and deadline', async () => {
    const task = await createTask({
      doDate: { kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' },
      deadline: { kind: 'instant', instant: '2027-01-03T05:00:00.000Z' },
    });

    expect(task.doDate).toEqual({ kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' });
    expect(task.deadline).toEqual({ kind: 'instant', instant: '2027-01-03T05:00:00.000Z' });
  });

  describe('in a category that does not exist', () => {
    it('refuses it', async () => {
      const response = await create({ title: 'Lost', categoryId: faker.string.uuid() });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with an ID already in use', () => {
    it('refuses it', async () => {
      const existing = await createTask();

      const response = await create({ id: existing.id, title: 'Again' });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('mixing structured fields and raw input', () => {
    it('refuses it', async () => {
      const response = await create({
        title: 'Both',
        rawInput: 'Both',
        inputAt: NOW.toISOString(),
        inputTz: MELBOURNE,
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('creating a task from raw input', () => {
  it('parses it as of when and where it was entered', async () => {
    const fishing = await createCategory({ name: 'Fishing' });

    const response = await create({
      rawInput: 'Buy line #fishing !!2 tomorrow 9am',
      inputAt: '2026-12-30T22:00:00.000Z',
      inputTz: MELBOURNE,
    });

    expect(response.statusCode).toBe(201);
    expect(response.json<Task>()).toMatchObject({
      title: 'Buy line',
      categoryId: fishing.id,
      priority: 2,
      doDate: { kind: 'floatingDateTime', date: '2027-01-01', time: '09:00' },
      needsParse: false,
    });
  });

  it("doesn't file it in an archived category", async () => {
    const fishing = await createCategory({ name: 'Fishing' });
    await archive(fishing);

    const task = (
      await create({
        rawInput: 'Buy line #fishing',
        inputAt: NOW.toISOString(),
        inputTz: MELBOURNE,
      })
    ).json<Task>();

    expect(task.categoryId).not.toBe(fishing.id);
  });

  it('counts relative times from when it was entered, not when it arrived', async () => {
    const task = (
      await create({
        rawInput: 'Call bank in 15 minutes',
        inputAt: '2026-12-31T10:00:00.000Z',
        inputTz: MELBOURNE,
      })
    ).json<Task>();

    expect(task.doDate).toEqual({ kind: 'instant', instant: '2026-12-31T10:15:00.000Z' });
  });

  it('keeps the text as the title when it is only tokens', async () => {
    const task = (
      await create({ rawInput: '!!1', inputAt: NOW.toISOString(), inputTz: MELBOURNE })
    ).json<Task>();

    expect(task.title).toBe('!!1');
  });

  describe('with a time zone the server does not recognise', () => {
    it('refuses it', async () => {
      const response = await create({
        rawInput: 'Something tomorrow',
        inputAt: NOW.toISOString(),
        inputTz: 'Mars/Olympus_Mons',
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('finding a task by ID', () => {
  const first = 'abcdef01-0000-7000-8000-000000000001';
  const second = 'abcdef02-0000-7000-8000-000000000002';

  beforeEach(async () => {
    await createTask({ id: first });
    await createTask({ id: second });
  });

  it('accepts the full ID', async () => {
    expect((await get(first)).json<Task>().id).toBe(first);
  });

  it('accepts a unique prefix', async () => {
    expect((await get('abcdef01')).json<Task>().id).toBe(first);
  });

  it('gives each task the shortest prefix that is unique', async () => {
    expect((await get(first)).json<Task>().shortId).toBe('abcdef01');
  });

  describe('with a prefix more than one task shares', () => {
    it('refuses to guess', async () => {
      const response = await get('abcdef');

      expect(response.statusCode).toBe(409);
    });
  });

  describe('with a prefix shorter than 6 characters', () => {
    it('refuses it', async () => {
      const response = await get('abcde');

      expect(response.statusCode).toBe(400);
    });
  });

  describe('that matches nothing', () => {
    it('answers not found', async () => {
      const response = await get('ffffff');

      expect(response.statusCode).toBe(404);
    });
  });
});

describe('updating a task', () => {
  let task: Task;

  beforeEach(async () => {
    task = await createTask({ priority: 3 });
  });

  it('changes only what was sent', async () => {
    const updated = (await update(task.id, { title: 'New title' })).json<Task>();

    expect(updated).toMatchObject({ title: 'New title', priority: 3, position: task.position });
  });

  it('clears the notes', async () => {
    const withNotes = await createTask({ notes: faker.lorem.sentence() });

    const response = await update(withNotes.id, { notes: null });

    expect(response.statusCode).toBe(200);
    expect(response.json<Task>().notes).toBeNull();
  });

  it('moves it to the end of its new priority group', async () => {
    const other = await createTask({ priority: 1 });

    const updated = (await update(task.id, { priority: 1 })).json<Task>();

    expect(updated.position > other.position).toBe(true);
  });

  it('keeps a position the client chose', async () => {
    const updated = (await update(task.id, { priority: 1, position: 'Zz' })).json<Task>();

    expect(updated.position).toBe('Zz');
  });

  it('clears a do date', async () => {
    await update(task.id, { doDate: floating('2027-01-05') });

    const updated = (await update(task.id, { doDate: null })).json<Task>();

    expect(updated.doDate).toBeNull();
  });

  it('stamps the fields that changed', async () => {
    await update(task.id, { title: 'Stamped' });

    const row = await database.app
      .selectFrom('tasks')
      .select('fieldClocks')
      .where('id', '=', task.id)
      .executeTakeFirstOrThrow();

    expect(row.fieldClocks.title).toBeDefined();
    expect((row.fieldClocks.title ?? '') > (row.fieldClocks.priority ?? '')).toBe(true);
  });

  describe('once it is completed', () => {
    it('stays completed', async () => {
      await complete(task.id);

      const updated = (await update(task.id, { title: 'Still done' })).json<Task>();

      expect(updated.completedAt).not.toBeNull();
    });
  });
});

describe('completing and reopening a task', () => {
  it('records when it was completed', async () => {
    const task = await createTask();

    const completed = (await complete(task.id)).json<Task>();

    expect(completed.completedAt).toBe(NOW.toISOString());
  });

  it('keeps the original time when completed again', async () => {
    const task = await createTask();
    await complete(task.id);
    server.clock.advance(60);

    const again = (await complete(task.id)).json<Task>();

    expect(again.completedAt).toBe(NOW.toISOString());
  });

  it('reopens it', async () => {
    const task = await createTask();
    await complete(task.id);

    const reopened = (await reopen(task.id)).json<Task>();

    expect(reopened.completedAt).toBeNull();
  });
});

describe('deleting a task', () => {
  it('removes it, leaving tombstones for it and its alarms', async () => {
    const task = await createTask();
    await database.app
      .insertInto('alarms')
      .values({
        userId: server.ownerId,
        taskId: task.id,
        kind: AlarmKind.Absolute,
        atInstant: '2027-01-02T00:00:00.000Z',
      })
      .execute();

    const response = await remove(task.id);
    const alarm = await database.app
      .selectFrom('alarms')
      .select('deletedAt')
      .executeTakeFirstOrThrow();

    expect(response.statusCode).toBe(204);
    expect((await get(task.id)).statusCode).toBe(404);
    expect(alarm.deletedAt).toBeInstanceOf(Date);
  });
});

describe('sub-tasks', () => {
  const completeWithSubTasks = (ref: string) =>
    api.call('completeTask', { method: 'POST', url: `/v1/tasks/${ref}/complete?subtasks=true` });

  it("puts a sub-task in its parent's category, after its siblings", async () => {
    const category = await createCategory({ name: faker.string.alphanumeric(10) });
    const parent = await createTask({ categoryId: category.id });
    const first = await createTask({ parentTaskId: parent.id, priority: 1 });

    const second = await createTask({ parentTaskId: parent.id, priority: 4 });

    expect(second).toMatchObject({ parentTaskId: parent.id, categoryId: category.id });
    expect(second.position > first.position).toBe(true);
  });

  it('moves sub-tasks with their parent', async () => {
    const parent = await createTask();
    const child = await createTask({ parentTaskId: parent.id });
    const category = await createCategory({ name: faker.string.alphanumeric(10) });

    await update(parent.id, { categoryId: category.id });

    expect((await get(child.id)).json<Task>().categoryId).toBe(category.id);
  });

  it('makes a sub-task a top-level task again', async () => {
    const parent = await createTask();
    const child = await createTask({ parentTaskId: parent.id });

    const response = await update(child.id, { parentTaskId: null });

    expect(response.json<Task>().parentTaskId).toBeNull();
  });

  it('deletes sub-tasks with their parent', async () => {
    const parent = await createTask();
    const child = await createTask({ parentTaskId: parent.id });

    await remove(parent.id);

    expect((await get(child.id)).statusCode).toBe(404);
  });

  describe('completing a parent', () => {
    it('leaves its sub-tasks open by default', async () => {
      const parent = await createTask();
      const child = await createTask({ parentTaskId: parent.id });

      await complete(parent.id);

      expect((await get(child.id)).json<Task>().completedAt).toBeNull();
    });

    it('completes its open sub-tasks when asked', async () => {
      const parent = await createTask();
      const child = await createTask({ parentTaskId: parent.id });

      await completeWithSubTasks(parent.id);

      expect((await get(child.id)).json<Task>().completedAt).not.toBeNull();
    });

    it('keeps when an already completed sub-task was completed', async () => {
      const parent = await createTask();
      const child = await createTask({ parentTaskId: parent.id });
      const done = (await complete(child.id)).json<Task>().completedAt;
      server.clock.set(new Date(NOW.getTime() + 60_000));

      await completeWithSubTasks(parent.id);

      expect((await get(child.id)).json<Task>().completedAt).toBe(done);
    });
  });

  describe('refused', () => {
    it('refuses a parent that is a sub-task', async () => {
      const parent = await createTask();
      const child = await createTask({ parentTaskId: parent.id });

      expect((await create({ title: 'Deep', parentTaskId: child.id })).statusCode).toBe(400);
    });

    it('refuses to make a task with sub-tasks a sub-task', async () => {
      const parent = await createTask();
      await createTask({ parentTaskId: parent.id });
      const other = await createTask();

      expect((await update(parent.id, { parentTaskId: other.id })).statusCode).toBe(400);
    });

    it('refuses to move a sub-task away from its parent', async () => {
      const parent = await createTask();
      const child = await createTask({ parentTaskId: parent.id });
      const category = await createCategory({ name: faker.string.alphanumeric(10) });

      expect((await update(child.id, { categoryId: category.id })).statusCode).toBe(400);
    });

    it('refuses a parent that does not exist', async () => {
      expect((await create({ title: 'Lost', parentTaskId: faker.string.uuid() })).statusCode).toBe(
        400,
      );
    });

    it('refuses a task as its own parent', async () => {
      const task = await createTask();

      expect((await update(task.id, { parentTaskId: task.id })).statusCode).toBe(400);
    });
  });
});

describe('listing tasks', () => {
  it('lists open tasks by default', async () => {
    const open = await createTask();
    const done = await createTask();
    await complete(done.id);

    expect((await list()).items.map((task) => task.id)).toEqual([open.id]);
  });

  it('lists completed tasks, most recent first', async () => {
    const earlier = await createTask();
    const later = await createTask();
    await complete(earlier.id);
    server.clock.advance(60);
    await complete(later.id);

    const ids = (await list('?status=completed')).items.map((task) => task.id);

    expect(ids).toEqual([later.id, earlier.id]);
  });

  it('filters by category', async () => {
    const work = await createCategory({ name: 'Work' });
    const inWork = await createTask({ categoryId: work.id });
    await createTask();

    expect((await list(`?category=${work.id}`)).items.map((task) => task.id)).toEqual([inWork.id]);
  });

  it('filters by parent, open and completed apart', async () => {
    const parent = await createTask();
    const open = await createTask({ parentTaskId: parent.id });
    const done = await createTask({ parentTaskId: parent.id });
    await complete(done.id);
    await createTask();

    const ids = async (status: string) =>
      (await list(`?parent=${parent.id}&status=${status}`)).items.map((task) => task.id);

    expect(await ids('open')).toEqual([open.id]);
    expect(await ids('completed')).toEqual([done.id]);
  });

  it('searches titles and notes, ignoring case', async () => {
    const byTitle = await createTask({ title: 'Renew Passport' });
    const byNotes = await createTask({ title: 'Post office', notes: 'bring passport photos' });
    await createTask({ title: 'Unrelated' });

    const ids = (await list('?q=PASSPORT')).items.map((task) => task.id).sort();

    expect(ids).toEqual([byTitle.id, byNotes.id].sort());
  });

  it('treats wildcards in a search as plain text', async () => {
    await createTask({ title: 'Plain' });

    expect((await list('?q=%25')).items).toEqual([]);
  });

  it('pages through the list with a cursor', async () => {
    const tasks = [await createTask(), await createTask(), await createTask()];

    const first = await list('?limit=2');
    const second = await list(`?limit=2&cursor=${first.nextCursor ?? ''}`);

    expect([...first.items, ...second.items].map((task) => task.id)).toEqual(
      tasks.map((task) => task.id),
    );
    expect(second.nextCursor).toBeNull();
  });

  describe('with a cursor the server did not issue', () => {
    it('refuses it', async () => {
      const response = await api.call('listTasks', {
        method: 'GET',
        url: '/v1/tasks?cursor=bm9wZQ',
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('the Today list', () => {
  const ids = async (tz?: string) => (await today(tz)).tasks.map((task) => task.title);

  it("uses the date in the client's time zone", async () => {
    await createTask({ title: 'New year', doDate: floating('2027-01-01') });

    expect((await today(MELBOURNE)).date).toBe('2027-01-01');
    expect(await ids(MELBOURNE)).toEqual(['New year']);
    expect(await ids('UTC')).toEqual([]);
  });

  it('reads an instant as a date in the time zone', async () => {
    await createTask({
      title: 'Evening call',
      doDate: { kind: 'instant', instant: '2027-01-01T10:00:00.000Z' },
    });

    expect(await ids(MELBOURNE)).toEqual(['Evening call']);
    expect(await ids('UTC')).toEqual([]);
  });

  it('includes earlier do dates, marked overdue', async () => {
    await createTask({ title: 'Late', doDate: floating('2026-12-20') });

    const [task] = (await today()).tasks;

    expect(task).toMatchObject({ title: 'Late', overdue: true });
  });

  it('leaves out later do dates', async () => {
    await createTask({ title: 'Later', doDate: floating('2027-01-02') });

    expect(await ids()).toEqual([]);
  });

  it('includes a deadline due today, whatever the do date', async () => {
    await createTask({
      title: 'Due',
      doDate: floating('2027-02-01'),
      deadline: floating('2027-01-01'),
    });

    expect(await ids()).toEqual(['Due']);
  });

  it('leaves out completed and deleted tasks', async () => {
    const done = await createTask({ title: 'Done', doDate: floating('2027-01-01') });
    const gone = await createTask({ title: 'Gone', doDate: floating('2027-01-01') });
    await complete(done.id);
    await remove(gone.id);

    expect(await ids()).toEqual([]);
  });

  it('leaves out tasks in an archived category, and in the categories beneath it', async () => {
    const hobbies = await createCategory({ name: 'Hobbies' });
    const fishing = await createCategory({ name: 'Fishing', parentId: hobbies.id });
    const due = floating('2027-01-01');
    await createTask({ title: 'Wax the board', categoryId: hobbies.id, doDate: due });
    await createTask({ title: 'Buy line', categoryId: fishing.id, doDate: due });
    await createTask({ title: 'Pay rent', doDate: due });

    await archive(hobbies);

    expect(await ids()).toEqual(['Pay rent']);
  });

  it('sorts by priority, then category tree order, then position', async () => {
    const zebra = await createCategory({ name: 'Zebra', position: 'a0' });
    const apple = await createCategory({ name: 'Apple', position: 'a1' });
    const due = floating('2027-01-01');
    await createTask({ title: 'Apple 3', categoryId: apple.id, doDate: due });
    await createTask({ title: 'Zebra 3 second', categoryId: zebra.id, doDate: due });
    await createTask({
      title: 'Zebra 3 first',
      categoryId: zebra.id,
      doDate: due,
      position: 'Zz',
    });
    await createTask({ title: 'Inbox 3', doDate: due });
    await createTask({ title: 'Apple 1', categoryId: apple.id, priority: 1, doDate: due });

    expect(await ids()).toEqual([
      'Apple 1',
      'Inbox 3',
      'Zebra 3 first',
      'Zebra 3 second',
      'Apple 3',
    ]);
  });

  describe('without a time zone', () => {
    it('refuses the request', async () => {
      const response = await api.call('getToday', { method: 'GET', url: '/v1/today' });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with a time zone the server does not recognise', () => {
    it('refuses the request', async () => {
      const response = await api.call('getToday', {
        method: 'GET',
        url: '/v1/today?tz=Mars%2FOlympus_Mons',
      });

      expect(response.statusCode).toBe(400);
    });
  });
});
