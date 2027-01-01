import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Place = components['schemas']['Place'];
type PlaceList = components['schemas']['PlaceList'];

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
  await database.migrator.deleteFrom('places').execute();
});

const placeFields = (overrides: Record<string, unknown> = {}) => ({
  name: faker.location.street(),
  latitude: faker.location.latitude(),
  longitude: faker.location.longitude(),
  radiusM: faker.number.int({ min: 50, max: 5000 }),
  ...overrides,
});

const create = (body: Record<string, unknown>) =>
  api.call('createPlace', { method: 'POST', url: '/v1/places', body });

const createPlace = async (overrides: Record<string, unknown> = {}): Promise<Place> =>
  (await create(placeFields(overrides))).json<Place>();

const update = (id: string, body: Record<string, unknown>) =>
  api.call('updatePlace', { method: 'PATCH', url: `/v1/places/${id}`, body });

const remove = (id: string) =>
  api.call('deletePlace', { method: 'DELETE', url: `/v1/places/${id}` });

const list = async (): Promise<Array<Place>> =>
  (await api.call('listPlaces', { method: 'GET', url: '/v1/places' })).json<PlaceList>().items;

describe('creating a place', () => {
  it('stores it with no address unless given one', async () => {
    const fields = placeFields();

    const response = await create(fields);

    expect(response.statusCode).toBe(201);
    expect(response.json<Place>()).toMatchObject({ ...fields, address: null });
  });

  it('keeps the address given', async () => {
    const address = faker.location.streetAddress();

    expect((await createPlace({ address })).address).toBe(address);
  });

  describe('with a radius too small for a geofence', () => {
    it('refuses it', async () => {
      const response = await create(placeFields({ radiusM: 10 }));

      expect(response.statusCode).toBe(400);
    });
  });

  describe('with an ID already in use', () => {
    it('refuses it', async () => {
      const id = faker.string.uuid();
      await create(placeFields({ id }));

      const response = await create(placeFields({ id }));

      expect(response.statusCode).toBe(409);
    });
  });
});

describe('listing places', () => {
  it('lists live places by name, ignoring case', async () => {
    await createPlace({ name: 'work' });
    await createPlace({ name: 'Home' });
    const gone = await createPlace({ name: 'Gym' });
    await remove(gone.id);

    expect((await list()).map((place) => place.name)).toEqual(['Home', 'work']);
  });
});

describe('updating a place', () => {
  let place: Place;

  beforeEach(async () => {
    place = await createPlace({ address: faker.location.streetAddress() });
  });

  it('moves it and resizes it', async () => {
    const response = await update(place.id, { latitude: 10, longitude: 20, radiusM: 250 });

    expect(response.json<Place>()).toMatchObject({ latitude: 10, longitude: 20, radiusM: 250 });
  });

  it('clears the address', async () => {
    const response = await update(place.id, { address: null });

    expect(response.json<Place>().address).toBeNull();
  });

  describe('when it does not exist', () => {
    it('answers not found', async () => {
      const response = await update(faker.string.uuid(), { name: 'Nowhere' });

      expect(response.statusCode).toBe(404);
    });
  });
});

describe('deleting a place', () => {
  it('answers no content, then not found', async () => {
    const place = await createPlace();

    const first = await remove(place.id);
    const second = await remove(place.id);

    expect(first.statusCode).toBe(204);
    expect(second.statusCode).toBe(404);
  });
});
