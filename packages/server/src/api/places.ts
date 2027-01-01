import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Kysely, Selectable, Transaction, Updateable } from 'kysely';
import pg from 'pg';
import type { Clock } from '../auth/interactions.js';
import type { Database, PlacesTable } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import { stampFields } from '../sync/field-clocks.js';
import type { HybridClock } from '../sync/hlc.js';
import type { Authenticator } from './authenticate.js';
import type { components } from './generated/schema.js';
import { conflict, notFound } from './problem.js';

type Schemas = components['schemas'];
type Place = Schemas['Place'];
type PlaceRow = Selectable<PlacesTable>;
type IdParams = { id: string };

/** Fields a place's field clocks track, named as the API names them. */
type PlaceField = 'name' | 'address' | 'latitude' | 'longitude' | 'radiusM';

const ALL_FIELDS: Array<PlaceField> = ['name', 'address', 'latitude', 'longitude', 'radiusM'];

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  error instanceof pg.DatabaseError && error.code === '23505' && error.constraint === constraint;

export const toPlace = (row: PlaceRow): Place => ({
  id: row.id,
  name: row.name,
  address: row.address,
  latitude: row.latitude,
  longitude: row.longitude,
  radiusM: row.radiusM,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** Locks a live place until the transaction ends, or throws `missing`. */
export const lockLivePlace = async (
  trx: Transaction<Database>,
  userId: string,
  id: string,
  missing: Error,
): Promise<PlaceRow> => {
  const row = await trx
    .selectFrom('places')
    .selectAll()
    .where('userId', '=', userId)
    .where('id', '=', id)
    .where('deletedAt', 'is', null)
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) {
    throw missing;
  }
  return row;
};

/** The places location alarms can use. */
export class PlaceService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
    private readonly clock: Clock,
  ) {}

  async listPlaces(request: FastifyRequest) {
    const { userId } = this.auth.principalOf(request);
    const rows = await this.db
      .selectFrom('places')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .orderBy(sql`lower(name)`)
      .orderBy('id')
      .execute();
    return { items: rows.map(toPlace) };
  }

  async createPlace(
    request: FastifyRequest<{ Body: Schemas['PlaceCreate'] }>,
    reply: FastifyReply,
  ) {
    const { userId } = this.auth.principalOf(request);
    const { id, name, address = null, latitude, longitude, radiusM } = request.body;
    const row = await this.db
      .insertInto('places')
      .values({
        ...(id === undefined ? {} : { id }),
        userId,
        name,
        address,
        latitude,
        longitude,
        radiusM,
        fieldClocks: stampFields(this.hlc, ALL_FIELDS),
      })
      .returningAll()
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'places_pkey')) {
          throw conflict('A place with that ID already exists.');
        }
        throw error;
      });
    return reply.code(201).send(toPlace(row));
  }

  async updatePlace(request: FastifyRequest<{ Params: IdParams; Body: Schemas['PlacePatch'] }>) {
    const { userId } = this.auth.principalOf(request);
    const patch = request.body;

    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await lockLivePlace(trx, userId, request.params.id, notFound('place'));
      const changes: Updateable<PlacesTable> = {};
      const changed: Array<PlaceField> = [];
      if (patch.name !== undefined && patch.name !== current.name) {
        changes.name = patch.name;
        changed.push('name');
      }
      if (patch.address !== undefined && patch.address !== current.address) {
        changes.address = patch.address;
        changed.push('address');
      }
      if (patch.latitude !== undefined && patch.latitude !== current.latitude) {
        changes.latitude = patch.latitude;
        changed.push('latitude');
      }
      if (patch.longitude !== undefined && patch.longitude !== current.longitude) {
        changes.longitude = patch.longitude;
        changed.push('longitude');
      }
      if (patch.radiusM !== undefined && patch.radiusM !== current.radiusM) {
        changes.radiusM = patch.radiusM;
        changed.push('radiusM');
      }
      if (changed.length === 0) {
        return toPlace(current);
      }

      const row = await trx
        .updateTable('places')
        .set({ ...changes, fieldClocks: stampFields(this.hlc, changed, current.fieldClocks) })
        .where('userId', '=', userId)
        .where('id', '=', current.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      return toPlace(row);
    });
  }

  async deletePlace(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    await this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await lockLivePlace(trx, userId, request.params.id, notFound('place'));
      const deletedAt = this.clock();
      await trx
        .updateTable('places')
        .set({ deletedAt })
        .where('userId', '=', userId)
        .where('id', '=', current.id)
        .execute();
      // Its location alarms become tombstones too, so devices stop watching the geofence.
      await trx
        .updateTable('alarms')
        .set({ deletedAt })
        .where('userId', '=', userId)
        .where('placeId', '=', current.id)
        .where('deletedAt', 'is', null)
        .execute();
    });
    return reply.code(204).send();
  }
}
