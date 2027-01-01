import { faker } from '@faker-js/faker';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Category = components['schemas']['Category'];
type CategoryList = components['schemas']['CategoryList'];
type Problem = components['schemas']['Problem'];

let database: TestDatabase;
let server: TestServer;
let api: ApiClient;
let readOnly: ApiClient;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
  const tokens = await issueTokens(server, 'tasks:read tasks:write categories:write');
  api = new ApiClient(server.app, tokens.accessToken);
  readOnly = new ApiClient(server.app, (await issueTokens(server, 'tasks:read')).accessToken);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

// Each test starts with only the Inbox.
beforeEach(async () => {
  await database.migrator.updateTable('categories').set({ parentId: null }).execute();
  await database.migrator.deleteFrom('categories').where('isInbox', '=', false).execute();
});

const uniqueName = () => `${faker.word.noun()} ${faker.string.alphanumeric(6)}`;

const list = async (client = api) =>
  (
    await client.call('listCategories', { method: 'GET', url: '/v1/categories' })
  ).json<CategoryList>().items;

const create = async (body: Record<string, unknown>) =>
  api.call('createCategory', { method: 'POST', url: '/v1/categories', body });

const createCategory = async (body: Record<string, unknown> = {}): Promise<Category> =>
  (await create({ name: uniqueName(), ...body })).json<Category>();

const update = (id: string, body: Record<string, unknown>) =>
  api.call('updateCategory', { method: 'PATCH', url: `/v1/categories/${id}`, body });

const remove = (id: string) =>
  api.call('deleteCategory', { method: 'DELETE', url: `/v1/categories/${id}` });

const inbox = async (): Promise<Category> => {
  const [first] = await list();
  if (first === undefined) {
    throw new Error('No Inbox');
  }
  return first;
};

const fieldClocks = async (id: string) =>
  (
    await database.app
      .selectFrom('categories')
      .select('fieldClocks')
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
  ).fieldClocks;

describe('without an access token', () => {
  it('refuses the request and says where to get one', async () => {
    const response = await new ApiClient(server.app, null).call('listCategories', {
      method: 'GET',
      url: '/v1/categories',
    });

    expect(response.statusCode).toBe(401);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['www-authenticate']).toContain(
      'resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/v1"',
    );
  });
});

describe('with an unknown access token', () => {
  it('refuses it as invalid', async () => {
    const response = await new ApiClient(server.app, 'not-a-token').call('listCategories', {
      method: 'GET',
      url: '/v1/categories',
    });

    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
  });
});

describe('with a token missing the scope an operation needs', () => {
  it('allows what the token covers', async () => {
    expect(await list(readOnly)).toHaveLength(1);
  });

  it('refuses the rest, naming the scope', async () => {
    const response = await readOnly.call('createCategory', {
      method: 'POST',
      url: '/v1/categories',
      body: { name: uniqueName() },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json<Problem>().detail).toContain('categories:write');
    expect(response.headers['www-authenticate']).toContain('error="insufficient_scope"');
  });
});

describe('listing categories', () => {
  it('lists the tree depth first, siblings by position, with the Inbox first', async () => {
    const work = await createCategory({ name: 'Work', position: 'a1' });
    const personal = await createCategory({ name: 'Personal', position: 'a0' });
    const fishing = await createCategory({ name: 'Fishing', parentId: personal.id });
    const garden = await createCategory({ name: 'Garden', parentId: personal.id, position: 'Zz' });

    const names = (await list()).map((category) => category.name);

    expect(names).toEqual(['Inbox', personal.name, garden.name, fishing.name, work.name]);
  });

  it('leaves out deleted categories', async () => {
    const category = await createCategory();
    await remove(category.id);

    expect((await list()).map((item) => item.id)).not.toContain(category.id);
  });
});

describe('creating a category', () => {
  it('returns the new category', async () => {
    const response = await create({ name: 'Fishing Trips' });

    expect(response.statusCode).toBe(201);
    expect(response.json<Category>()).toMatchObject({
      name: 'Fishing Trips',
      parentId: null,
      isInbox: false,
    });
  });

  it('keeps an ID the client chose', async () => {
    const id = faker.string.uuid();

    const category = await createCategory({ id });

    expect(category.id).toBe(id);
  });

  it('puts it after its siblings when no position is given', async () => {
    const first = await createCategory();
    const second = await createCategory();

    expect(second.position > first.position).toBe(true);
  });

  it('stamps every field with the server clock', async () => {
    const category = await createCategory();

    expect(Object.keys(await fieldClocks(category.id)).sort()).toEqual([
      'name',
      'parentId',
      'position',
    ]);
  });

  describe('with a name already in use, in any case', () => {
    it('refuses it', async () => {
      await createCategory({ name: 'Fishing' });

      const response = await create({ name: 'fishing' });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('with a name used only by a deleted category', () => {
    it('allows it', async () => {
      const old = await createCategory({ name: 'Fishing' });
      await remove(old.id);

      const response = await create({ name: 'Fishing' });

      expect(response.statusCode).toBe(201);
    });
  });

  describe('with an ID already in use', () => {
    it('refuses it', async () => {
      const existing = await createCategory();

      const response = await create({ id: existing.id, name: uniqueName() });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('under a parent that does not exist', () => {
    it('refuses it', async () => {
      const response = await create({ name: uniqueName(), parentId: faker.string.uuid() });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with a field the API does not define', () => {
    it('refuses it rather than ignoring it', async () => {
      const response = await create({ name: uniqueName(), colour: 'red' });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with a position that is not a fractional index', () => {
    it('refuses it', async () => {
      const response = await create({ name: uniqueName(), position: 'a' });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('updating a category', () => {
  let category: Category;

  beforeEach(async () => {
    category = await createCategory();
  });

  it('renames it', async () => {
    const response = await update(category.id, { name: 'Renamed' });

    expect(response.json<Category>().name).toBe('Renamed');
  });

  it('stamps only the fields that changed, later than before', async () => {
    const before = await fieldClocks(category.id);

    await update(category.id, { name: 'Renamed' });
    const after = await fieldClocks(category.id);

    expect((after.name ?? '') > (before.name ?? '')).toBe(true);
    expect(after.position).toBe(before.position);
  });

  it('moves it to the end of its new parent', async () => {
    const parent = await createCategory();
    const sibling = await createCategory({ parentId: parent.id });

    const moved = (await update(category.id, { parentId: parent.id })).json<Category>();

    expect(moved.parentId).toBe(parent.id);
    expect(moved.position > sibling.position).toBe(true);
  });

  it('moves it back to the top level', async () => {
    const parent = await createCategory();
    await update(category.id, { parentId: parent.id });

    const moved = (await update(category.id, { parentId: null })).json<Category>();

    expect(moved.parentId).toBeNull();
  });

  it('archives it, keeping its tasks and its place in the list', async () => {
    const archivedAt = '2027-01-01T09:00:00.000Z';

    const archived = (await update(category.id, { archivedAt })).json<Category>();

    expect(archived.archivedAt).toBe(archivedAt);
    expect((await list()).map((row) => row.id)).toContain(category.id);
  });

  it('unarchives it', async () => {
    await update(category.id, { archivedAt: '2027-01-01T09:00:00.000Z' });

    const restored = (await update(category.id, { archivedAt: null })).json<Category>();

    expect(restored.archivedAt).toBeNull();
  });

  describe('when the move would put it inside itself', () => {
    it('refuses it', async () => {
      const child = await createCategory({ parentId: category.id });
      const grandchild = await createCategory({ parentId: child.id });

      const response = await update(category.id, { parentId: grandchild.id });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('to a name another category has', () => {
    it('refuses it', async () => {
      const other = await createCategory();

      const response = await update(category.id, { name: other.name.toUpperCase() });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('when it does not exist', () => {
    it('answers not found', async () => {
      const response = await update(faker.string.uuid(), { name: uniqueName() });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('with nothing to change', () => {
    it('refuses the empty patch', async () => {
      const response = await update(category.id, {});

      expect(response.statusCode).toBe(400);
    });
  });
});

describe('the Inbox', () => {
  it('cannot be renamed', async () => {
    const response = await update((await inbox()).id, { name: 'Elsewhere' });

    expect(response.statusCode).toBe(409);
  });

  it('cannot be moved', async () => {
    const parent = await createCategory();

    const response = await update((await inbox()).id, { parentId: parent.id });

    expect(response.statusCode).toBe(409);
  });

  it('cannot be deleted', async () => {
    const response = await remove((await inbox()).id);

    expect(response.statusCode).toBe(409);
  });

  it('cannot be archived', async () => {
    const response = await update((await inbox()).id, { archivedAt: '2027-01-01T09:00:00.000Z' });

    expect(response.statusCode).toBe(409);
  });
});

describe('deleting a category', () => {
  it('leaves a tombstone for sync', async () => {
    const category = await createCategory();

    const response = await remove(category.id);
    const row = await database.app
      .selectFrom('categories')
      .select('deletedAt')
      .where('id', '=', category.id)
      .executeTakeFirstOrThrow();

    expect(response.statusCode).toBe(204);
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  describe('with child categories', () => {
    let grandparent: Category;
    let parent: Category;
    let sibling: Category;
    let children: Array<Category>;

    beforeEach(async () => {
      grandparent = await createCategory();
      parent = await createCategory({ parentId: grandparent.id });
      sibling = await createCategory({ parentId: grandparent.id });
      children = [
        await createCategory({ parentId: parent.id }),
        await createCategory({ parentId: parent.id }),
      ];
    });

    const subject = () => remove(parent.id);

    it('moves them up one level, after their new siblings and in their order', async () => {
      await subject();

      const underGrandparent = (await list()).filter((row) => row.parentId === grandparent.id);
      expect(underGrandparent.map((row) => row.id)).toEqual([
        sibling.id,
        ...children.map((child) => child.id),
      ]);
    });

    it('stamps the move so devices take it', async () => {
      const before = await fieldClocks(children[0]?.id ?? '');

      await subject();

      const after = await fieldClocks(children[0]?.id ?? '');
      expect(after.parentId).not.toBe(before.parentId);
      expect(after.position).not.toBe(before.position);
    });
  });

  describe('with tasks', () => {
    const task = async (categoryId: string, completed = false) => {
      const row = await database.app
        .insertInto('tasks')
        .values({
          userId: server.ownerId,
          categoryId,
          title: faker.lorem.words(2),
          position: 'a0',
          completedAt: completed ? new Date() : null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    };

    const categoryOf = async (taskId: string) =>
      (
        await database.app
          .selectFrom('tasks')
          .select('categoryId')
          .where('id', '=', taskId)
          .executeTakeFirstOrThrow()
      ).categoryId;

    afterEach(async () => {
      await database.migrator.deleteFrom('tasks').execute();
    });

    describe('in a top-level category', () => {
      it('moves open and completed tasks to the Inbox', async () => {
        const category = await createCategory();
        const open = await task(category.id);
        const done = await task(category.id, true);

        await remove(category.id);

        expect(await categoryOf(open)).toBe((await inbox()).id);
        expect(await categoryOf(done)).toBe((await inbox()).id);
      });
    });

    describe('in a child category', () => {
      it('moves them to the parent', async () => {
        const parent = await createCategory();
        const child = await createCategory({ parentId: parent.id });
        const open = await task(child.id);

        await remove(child.id);

        expect(await categoryOf(open)).toBe(parent.id);
      });
    });
  });

  describe('when it was already deleted', () => {
    it('answers not found', async () => {
      const category = await createCategory();
      await remove(category.id);

      const response = await remove(category.id);

      expect(response.statusCode).toBe(404);
    });
  });
});
