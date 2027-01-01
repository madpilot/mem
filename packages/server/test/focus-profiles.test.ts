import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Category = components['schemas']['Category'];
type FocusProfile = components['schemas']['FocusProfile'];
type FocusProfileList = components['schemas']['FocusProfileList'];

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
  await database.migrator.deleteFrom('focusProfiles').execute();
});

const uniqueName = () => `${faker.word.noun()} ${faker.string.alphanumeric(6)}`;

const createCategory = async (): Promise<Category> =>
  (
    await api.call('createCategory', {
      method: 'POST',
      url: '/v1/categories',
      body: { name: uniqueName() },
    })
  ).json<Category>();

const create = (body: Record<string, unknown>) =>
  api.call('createFocusProfile', { method: 'POST', url: '/v1/focus-profiles', body });

const createProfile = async (body: Record<string, unknown> = {}): Promise<FocusProfile> =>
  (await create({ name: uniqueName(), ...body })).json<FocusProfile>();

const update = (id: string, body: Record<string, unknown>) =>
  api.call('updateFocusProfile', { method: 'PATCH', url: `/v1/focus-profiles/${id}`, body });

const remove = (id: string) =>
  api.call('deleteFocusProfile', { method: 'DELETE', url: `/v1/focus-profiles/${id}` });

const list = async (): Promise<Array<FocusProfile>> =>
  (
    await api.call('listFocusProfiles', { method: 'GET', url: '/v1/focus-profiles' })
  ).json<FocusProfileList>().items;

describe('creating a focus profile', () => {
  it('hides nothing and stays quiet unless told otherwise', async () => {
    const response = await create({ name: 'Work' });

    expect(response.statusCode).toBe(201);
    expect(response.json<FocusProfile>()).toMatchObject({
      name: 'Work',
      hiddenCategoryIds: [],
      notifyOnActivate: false,
    });
  });

  it('hides the categories given', async () => {
    const category = await createCategory();

    const profile = await createProfile({
      hiddenCategoryIds: [category.id],
      notifyOnActivate: true,
    });

    expect(profile).toMatchObject({ hiddenCategoryIds: [category.id], notifyOnActivate: true });
  });

  describe('hiding a category that does not exist', () => {
    it('refuses it', async () => {
      const response = await create({
        name: uniqueName(),
        hiddenCategoryIds: [faker.string.uuid()],
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with a name already in use, in any case', () => {
    it('refuses it', async () => {
      await createProfile({ name: 'Sleep' });

      const response = await create({ name: 'SLEEP' });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('with a name used only by a deleted profile', () => {
    it('allows it', async () => {
      const old = await createProfile({ name: 'Driving' });
      await remove(old.id);

      const response = await create({ name: 'Driving' });

      expect(response.statusCode).toBe(201);
    });
  });
});

describe('listing focus profiles', () => {
  it('lists live profiles by name, ignoring case', async () => {
    await createProfile({ name: 'work' });
    await createProfile({ name: 'Personal' });

    expect((await list()).map((profile) => profile.name)).toEqual(['Personal', 'work']);
  });
});

describe('updating a focus profile', () => {
  let profile: FocusProfile;

  beforeEach(async () => {
    profile = await createProfile();
  });

  it('replaces the hidden categories', async () => {
    const category = await createCategory();

    const response = await update(profile.id, { hiddenCategoryIds: [category.id] });

    expect(response.json<FocusProfile>().hiddenCategoryIds).toEqual([category.id]);
  });

  describe('to a name another profile has', () => {
    it('refuses it', async () => {
      const other = await createProfile();

      const response = await update(profile.id, { name: other.name });

      expect(response.statusCode).toBe(409);
    });
  });

  describe('when it does not exist', () => {
    it('answers not found', async () => {
      const response = await update(faker.string.uuid(), { notifyOnActivate: true });

      expect(response.statusCode).toBe(404);
    });
  });
});

describe('with only the tasks scopes', () => {
  it('can list focus profiles but not change them', async () => {
    const reader = new ApiClient(
      server.app,
      (await issueTokens(server, 'tasks:read tasks:write')).accessToken,
    );

    const listed = await reader.call('listFocusProfiles', {
      method: 'GET',
      url: '/v1/focus-profiles',
    });
    const created = await reader.call('createFocusProfile', {
      method: 'POST',
      url: '/v1/focus-profiles',
      body: { name: uniqueName() },
    });

    expect(listed.statusCode).toBe(200);
    expect(created.statusCode).toBe(403);
  });
});
