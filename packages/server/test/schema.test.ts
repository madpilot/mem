import { faker } from '@faker-js/faker';
import { sql } from 'kysely';
import type { Insertable, Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AlarmAnchor, AlarmKind, LocationTrigger, RecurrenceBasis } from '../src/db/schema.js';
import type { Database, TasksTable } from '../src/db/schema.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';

let database: TestDatabase;
let db: Kysely<Database>;

beforeAll(async () => {
  database = await startDatabase();
  db = database.app;
});

afterAll(async () => {
  await database.stop();
});

const createUser = async (): Promise<string> => {
  const user = await db
    .insertInto('users')
    .values({ displayName: faker.person.fullName(), passwordHash: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  return user.id;
};

const createCategory = async (userId: string, name: string = faker.string.uuid()) => {
  return db
    .insertInto('categories')
    .values({ userId, name, position: 'a0', parentId: null })
    .returningAll()
    .executeTakeFirstOrThrow();
};

type TaskOverrides = Partial<Insertable<TasksTable>>;

const createTask = async (userId: string, categoryId: string, overrides: TaskOverrides = {}) => {
  return db
    .insertInto('tasks')
    .values({
      userId,
      categoryId,
      title: faker.lorem.words(3),
      notes: null,
      position: 'a0',
      doDate: null,
      doTime: null,
      doInstant: null,
      deadlineDate: null,
      deadlineTime: null,
      deadlineInstant: null,
      completedAt: null,
      recurrenceRule: null,
      recurrenceBasis: null,
      rawInput: null,
      inputAt: null,
      inputTz: null,
      ...overrides,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
};

describe('the runtime role', () => {
  it('reads and writes rows', async () => {
    const userId = await createUser();
    const category = await createCategory(userId);

    await expect(createTask(userId, category.id)).resolves.toMatchObject({ userId });
  });

  it('cannot change the schema', async () => {
    await expect(sql`CREATE TABLE mem.intruder (id int)`.execute(db)).rejects.toThrow(
      /permission denied for schema mem/,
    );
  });

  it('cannot read the migration history', async () => {
    await expect(sql`SELECT * FROM mem_meta.kysely_migration`.execute(db)).rejects.toThrow(
      /permission denied for schema mem_meta/,
    );
  });

  it('appends to the audit log', async () => {
    await expect(
      db
        .insertInto('auditEvents')
        .values({ userId: null, type: 'login.failed', clientId: null, ip: null, userAgent: null })
        .execute(),
    ).resolves.toBeDefined();
  });

  it('cannot rewrite the audit log', async () => {
    await expect(db.deleteFrom('auditEvents').execute()).rejects.toThrow(
      /permission denied for table audit_events/,
    );
  });
});

describe('categories', () => {
  let userId: string;

  beforeEach(async () => {
    userId = await createUser();
  });

  it('rejects a name already in use, ignoring case', async () => {
    await createCategory(userId, 'Fishing');

    await expect(createCategory(userId, 'FISHING')).rejects.toThrow(/categories_live_name/);
  });

  it('allows the name of a deleted category to be reused', async () => {
    const deleted = await createCategory(userId, 'Fishing');
    await db
      .updateTable('categories')
      .set({ deletedAt: new Date() })
      .where('id', '=', deleted.id)
      .execute();

    await expect(createCategory(userId, 'Fishing')).resolves.toMatchObject({ name: 'Fishing' });
  });

  it('allows the same name for different users', async () => {
    await createCategory(userId, 'Fishing');

    await expect(createCategory(await createUser(), 'Fishing')).resolves.toBeDefined();
  });

  it('rejects a second Inbox', async () => {
    await db
      .insertInto('categories')
      .values({ userId, name: 'Inbox', position: 'a0', parentId: null, isInbox: true })
      .execute();

    await expect(
      db
        .insertInto('categories')
        .values({ userId, name: 'Inbox 2', position: 'a1', parentId: null, isInbox: true })
        .execute(),
    ).rejects.toThrow(/categories_one_inbox/);
  });

  it('rejects a nested Inbox', async () => {
    const parent = await createCategory(userId);

    await expect(
      db
        .insertInto('categories')
        .values({ userId, name: 'Inbox', position: 'a0', parentId: parent.id, isInbox: true })
        .execute(),
    ).rejects.toThrow(/inbox_is_top_level/);
  });

  it('rejects deleting the Inbox', async () => {
    const inbox = await db
      .insertInto('categories')
      .values({ userId, name: 'Inbox', position: 'a0', parentId: null, isInbox: true })
      .returning('id')
      .executeTakeFirstOrThrow();

    await expect(
      db
        .updateTable('categories')
        .set({ deletedAt: new Date() })
        .where('id', '=', inbox.id)
        .execute(),
    ).rejects.toThrow(/inbox_is_never_deleted/);
  });

  it('rejects a parent that belongs to another user', async () => {
    const othersCategory = await createCategory(await createUser());

    await expect(
      db
        .insertInto('categories')
        .values({ userId, name: 'Child', position: 'a0', parentId: othersCategory.id })
        .execute(),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('tasks', () => {
  let userId: string;
  let categoryId: string;

  beforeEach(async () => {
    userId = await createUser();
    categoryId = (await createCategory(userId)).id;
  });

  it('defaults the priority to 3', async () => {
    await expect(createTask(userId, categoryId)).resolves.toMatchObject({ priority: 3 });
  });

  it('rejects a priority outside 1 to 4', async () => {
    await expect(createTask(userId, categoryId, { priority: 5 })).rejects.toThrow(
      /tasks_priority_check/,
    );
  });

  it.each([
    ['a floating date', { doDate: '2027-01-02' }],
    ['a floating date and time', { doDate: '2027-01-02', doTime: '09:00' }],
    ['an instant', { doInstant: '2027-01-01T22:00:00Z' }],
  ])('accepts %s as a do date', async (_shape, overrides: TaskOverrides) => {
    await expect(createTask(userId, categoryId, overrides)).resolves.toBeDefined();
  });

  it.each([
    ['a time without a date', { doTime: '09:00' }],
    ['a date and an instant', { doDate: '2027-01-02', doInstant: '2027-01-01T22:00:00Z' }],
  ])('rejects %s as a do date', async (_shape, overrides: TaskOverrides) => {
    await expect(createTask(userId, categoryId, overrides)).rejects.toThrow(/do_date_shape/);
  });

  it('returns floating dates and times as written, whatever the server time zone', async () => {
    const task = await createTask(userId, categoryId, { doDate: '2027-01-02', doTime: '09:00' });

    expect(task).toMatchObject({ doDate: '2027-01-02', doTime: '09:00:00' });
  });

  it('rejects a recurrence rule without a basis', async () => {
    await expect(
      createTask(userId, categoryId, { recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO' }),
    ).rejects.toThrow(/recurrence_is_complete/);
  });

  it('accepts a recurrence rule with a basis', async () => {
    await expect(
      createTask(userId, categoryId, {
        recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO',
        recurrenceBasis: RecurrenceBasis.Schedule,
      }),
    ).resolves.toBeDefined();
  });

  it('rejects a task awaiting parsing without its input', async () => {
    await expect(createTask(userId, categoryId, { needsParse: true })).rejects.toThrow(
      /parse_input_is_complete/,
    );
  });

  it('rejects a category that belongs to another user', async () => {
    const othersCategory = await createCategory(await createUser());

    await expect(createTask(userId, othersCategory.id)).rejects.toThrow(/foreign key/);
  });
});

describe('alarms', () => {
  let userId: string;
  let taskId: string;

  beforeEach(async () => {
    userId = await createUser();
    taskId = (await createTask(userId, (await createCategory(userId)).id)).id;
  });

  const createAlarm = (values: Omit<Insertable<Database['alarms']>, 'userId' | 'taskId'>) =>
    db
      .insertInto('alarms')
      .values({ userId, taskId, ...values })
      .execute();

  const empty = {
    atDate: null,
    atTime: null,
    atInstant: null,
    relativeAnchor: null,
    relativeOffsetMinutes: null,
    placeId: null,
    locationTrigger: null,
    snoozedUntil: null,
  };

  it('accepts a relative alarm', async () => {
    await expect(
      createAlarm({
        ...empty,
        kind: AlarmKind.Relative,
        relativeAnchor: AlarmAnchor.Deadline,
        relativeOffsetMinutes: -15,
      }),
    ).resolves.toBeDefined();
  });

  it('rejects an absolute alarm with only a date', async () => {
    await expect(
      createAlarm({ ...empty, kind: AlarmKind.Absolute, atDate: '2027-01-02' }),
    ).rejects.toThrow(/columns_match_kind/);
  });

  it('rejects columns that belong to another kind', async () => {
    await expect(
      createAlarm({
        ...empty,
        kind: AlarmKind.Relative,
        relativeAnchor: AlarmAnchor.Do,
        relativeOffsetMinutes: 0,
        atInstant: '2027-01-01T22:00:00Z',
      }),
    ).rejects.toThrow(/columns_match_kind/);
  });

  it('accepts a location alarm on a place', async () => {
    const place = await db
      .insertInto('places')
      .values({
        userId,
        name: 'Home',
        address: null,
        latitude: -37.8,
        longitude: 144.9,
        radiusM: 100,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    await expect(
      createAlarm({
        ...empty,
        kind: AlarmKind.Location,
        placeId: place.id,
        locationTrigger: LocationTrigger.Arrive,
      }),
    ).resolves.toBeDefined();
  });
});

describe('places', () => {
  it('rejects a radius too small to monitor', async () => {
    const userId = await createUser();

    await expect(
      db
        .insertInto('places')
        .values({ userId, name: 'Desk', address: null, latitude: 0, longitude: 0, radiusM: 10 })
        .execute(),
    ).rejects.toThrow(/places_radius_m_check/);
  });
});

describe('focus profiles', () => {
  it('rejects a name already in use, ignoring case', async () => {
    const userId = await createUser();
    await db.insertInto('focusProfiles').values({ userId, name: 'Work' }).execute();

    await expect(
      db.insertInto('focusProfiles').values({ userId, name: 'work' }).execute(),
    ).rejects.toThrow(/focus_profiles_live_name/);
  });
});

describe('sync columns', () => {
  let userId: string;

  beforeEach(async () => {
    userId = await createUser();
  });

  it('gives new rows a UUIDv7 id', async () => {
    const category = await createCategory(userId);

    expect(category.id.charAt(14)).toBe('7');
  });

  it('moves a row to the end of the change feed when it changes', async () => {
    const category = await createCategory(userId);
    const later = await createCategory(userId);

    const updated = await db
      .updateTable('categories')
      .set({ name: 'Renamed' })
      .where('id', '=', category.id)
      .returning(['seq', 'updatedAt'])
      .executeTakeFirstOrThrow();

    expect(BigInt(updated.seq)).toBeGreaterThan(BigInt(later.seq));
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(category.updatedAt.getTime());
  });

  it('ignores a sequence number the writer tries to set', async () => {
    const category = await createCategory(userId);

    await sql`UPDATE categories SET seq = 1 WHERE id = ${category.id}`.execute(db);

    const row = await db
      .selectFrom('categories')
      .select('seq')
      .where('id', '=', category.id)
      .executeTakeFirstOrThrow();
    expect(row.seq).not.toBe('1');
  });
});
