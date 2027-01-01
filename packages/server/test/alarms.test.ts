import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Alarm = components['schemas']['Alarm'];
type Task = components['schemas']['Task'];
type Place = components['schemas']['Place'];

let database: TestDatabase;
let server: TestServer;
let api: ApiClient;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
  api = new ApiClient(
    server.app,
    (await issueTokens(server, 'tasks:read tasks:write')).accessToken,
  );
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

beforeEach(async () => {
  await database.migrator.deleteFrom('alarms').execute();
  await database.migrator.deleteFrom('tasks').execute();
  await database.migrator.deleteFrom('places').execute();
});

const createTask = async (): Promise<Task> =>
  (
    await api.call('createTask', {
      method: 'POST',
      url: '/v1/tasks',
      body: { title: faker.lorem.words(3) },
    })
  ).json<Task>();

const createPlace = async (): Promise<Place> =>
  (
    await api.call('createPlace', {
      method: 'POST',
      url: '/v1/places',
      body: {
        name: faker.location.street(),
        latitude: faker.location.latitude(),
        longitude: faker.location.longitude(),
        radiusM: 100,
      },
    })
  ).json<Place>();

const create = (taskRef: string, body: Record<string, unknown>) =>
  api.call('createAlarm', { method: 'POST', url: `/v1/tasks/${taskRef}/alarms`, body });

const createAlarm = async (taskRef: string, body: Record<string, unknown>): Promise<Alarm> =>
  (await create(taskRef, body)).json<Alarm>();

const update = (id: string, body: Record<string, unknown>) =>
  api.call('updateAlarm', { method: 'PATCH', url: `/v1/alarms/${id}`, body });

const snooze = (id: string, until: string) =>
  api.call('snoozeAlarm', { method: 'POST', url: `/v1/alarms/${id}/snooze`, body: { until } });

const remove = (id: string) =>
  api.call('deleteAlarm', { method: 'DELETE', url: `/v1/alarms/${id}` });

const alarmsOf = async (taskRef: string): Promise<Array<Alarm>> =>
  (await api.call('getTask', { method: 'GET', url: `/v1/tasks/${taskRef}` })).json<Task>().alarms;

const fieldClocks = async (id: string) =>
  (
    await database.app
      .selectFrom('alarms')
      .select('fieldClocks')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).fieldClocks;

describe('adding an alarm', () => {
  let task: Task;

  beforeEach(async () => {
    task = await createTask();
  });

  describe('at a time', () => {
    it('adds it to the task', async () => {
      const at = { kind: 'floatingDateTime', date: '2027-01-04', time: '09:30' };

      const response = await create(task.id, { kind: 'absolute', at });

      expect(response.statusCode).toBe(201);
      expect(await alarmsOf(task.id)).toEqual([
        expect.objectContaining({ kind: 'absolute', at, isPriority: false, snoozedUntil: null }),
      ]);
    });

    it('takes an instant', async () => {
      const at = { kind: 'instant', instant: '2027-01-04T09:30:00.000Z' };

      const alarm = await createAlarm(task.id, { kind: 'absolute', at });

      expect(alarm).toMatchObject({ kind: 'absolute', at });
    });

    it('refuses a date with no time', async () => {
      const response = await create(task.id, {
        kind: 'absolute',
        at: { kind: 'floatingDate', date: '2027-01-04' },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('relative to the do date', () => {
    it('adds it as a priority alarm when asked', async () => {
      const alarm = await createAlarm(task.id, {
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: -15,
        isPriority: true,
      });

      expect(alarm).toMatchObject({
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: -15,
        isPriority: true,
      });
    });
  });

  describe('at a place', () => {
    it('adds it', async () => {
      const place = await createPlace();

      const alarm = await createAlarm(task.id, {
        kind: 'location',
        placeId: place.id,
        trigger: 'arrive',
      });

      expect(alarm).toMatchObject({ kind: 'location', placeId: place.id, trigger: 'arrive' });
    });

    it('refuses a place that does not exist', async () => {
      const response = await create(task.id, {
        kind: 'location',
        placeId: faker.string.uuid(),
        trigger: 'leave',
      });

      expect(response.statusCode).toBe(400);
    });
  });

  it('accepts a task ID prefix', async () => {
    const response = await create(task.shortId, {
      kind: 'relative',
      anchor: 'deadline',
      offsetMinutes: 0,
    });

    expect(response.statusCode).toBe(201);
    expect(response.json<Alarm>().taskId).toBe(task.id);
  });

  it('stamps every field it sets', async () => {
    const alarm = await createAlarm(task.id, {
      kind: 'relative',
      anchor: 'do',
      offsetMinutes: 30,
    });

    expect(Object.keys(await fieldClocks(alarm.id)).sort()).toEqual([
      'anchor',
      'isPriority',
      'offsetMinutes',
    ]);
  });

  describe('to a task that does not exist', () => {
    it('answers not found', async () => {
      const response = await create(faker.string.uuid(), {
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: 0,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('with an ID already in use', () => {
    it('refuses it', async () => {
      const id = faker.string.uuid();
      await create(task.id, { id, kind: 'relative', anchor: 'do', offsetMinutes: 0 });

      const response = await create(task.id, {
        id,
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: 5,
      });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('with a field that belongs to another kind of alarm', () => {
    it('refuses it', async () => {
      const response = await create(task.id, {
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: 0,
        trigger: 'arrive',
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('changing an alarm', () => {
  let alarm: Alarm;

  beforeEach(async () => {
    const task = await createTask();
    alarm = await createAlarm(task.id, { kind: 'relative', anchor: 'do', offsetMinutes: 0 });
  });

  it('makes it a priority alarm', async () => {
    const response = await update(alarm.id, { isPriority: true });

    expect(response.json<Alarm>().isPriority).toBe(true);
  });

  it('stamps only the field that changed, later than before', async () => {
    const before = await fieldClocks(alarm.id);

    await update(alarm.id, { isPriority: true });

    const after = await fieldClocks(alarm.id);
    expect(after.anchor).toBe(before.anchor);
    expect((after.isPriority ?? '') > (before.isPriority ?? '')).toBe(true);
  });

  describe('when it was snoozed', () => {
    const until = '2027-01-04T10:00:00.000Z';

    beforeEach(async () => {
      await snooze(alarm.id, until);
    });

    it('records the snooze', async () => {
      const [stored] = await alarmsOf(alarm.taskId);

      expect(stored?.snoozedUntil).toBe(until);
    });

    it('clears the snooze', async () => {
      const response = await update(alarm.id, { snoozedUntil: null });

      expect(response.json<Alarm>().snoozedUntil).toBeNull();
    });
  });

  describe('to change what triggers it', () => {
    it('refuses, since that means a new alarm', async () => {
      const response = await update(alarm.id, { offsetMinutes: 10 });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('when it does not exist', () => {
    it('answers not found', async () => {
      const response = await update(faker.string.uuid(), { isPriority: true });

      expect(response.statusCode).toBe(404);
    });
  });
});

describe('deleting an alarm', () => {
  it('removes it from the task and leaves a tombstone for sync', async () => {
    const task = await createTask();
    const alarm = await createAlarm(task.id, { kind: 'relative', anchor: 'do', offsetMinutes: 0 });

    const response = await remove(alarm.id);

    const row = await database.app
      .selectFrom('alarms')
      .select('deletedAt')
      .where('id', '=', alarm.id)
      .executeTakeFirstOrThrow();
    expect(response.statusCode).toBe(204);
    expect(await alarmsOf(task.id)).toEqual([]);
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  describe('when it was already deleted', () => {
    it('answers not found', async () => {
      const task = await createTask();
      const alarm = await createAlarm(task.id, {
        kind: 'relative',
        anchor: 'do',
        offsetMinutes: 0,
      });
      await remove(alarm.id);

      const response = await remove(alarm.id);

      expect(response.statusCode).toBe(404);
    });
  });
});

describe('deleting the place a location alarm uses', () => {
  it('deletes the alarm too', async () => {
    const task = await createTask();
    const place = await createPlace();
    await createAlarm(task.id, { kind: 'location', placeId: place.id, trigger: 'arrive' });

    await api.call('deletePlace', { method: 'DELETE', url: `/v1/places/${place.id}` });

    expect(await alarmsOf(task.id)).toEqual([]);
  });
});
