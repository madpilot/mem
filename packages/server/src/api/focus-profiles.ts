import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Kysely, Selectable, Transaction, Updateable } from 'kysely';
import pg from 'pg';
import type { Clock } from '../auth/interactions.js';
import type { Database, FocusProfilesTable } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import { stampFields } from '../sync/field-clocks.js';
import type { HybridClock } from '../sync/hlc.js';
import type { Authenticator } from './authenticate.js';
import type { components } from './generated/schema.js';
import { badRequest, conflict, notFound } from './problem.js';

type Schemas = components['schemas'];
type FocusProfile = Schemas['FocusProfile'];
type FocusProfileRow = Selectable<FocusProfilesTable>;
type IdParams = { id: string };

/** Fields a focus profile's field clocks track, named as the API names them. */
type FocusProfileField = 'name' | 'hiddenCategoryIds' | 'notifyOnActivate';

const ALL_FIELDS: Array<FocusProfileField> = ['name', 'hiddenCategoryIds', 'notifyOnActivate'];

const NAME_TAKEN = 'Another focus profile already has that name.';

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  error instanceof pg.DatabaseError && error.code === '23505' && error.constraint === constraint;

export const toFocusProfile = (row: FocusProfileRow): FocusProfile => ({
  id: row.id,
  name: row.name,
  hiddenCategoryIds: row.hiddenCategoryIds,
  notifyOnActivate: row.notifyOnActivate,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const sameMembers = (a: Array<string>, b: Array<string>): boolean => {
  const set = new Set(a);
  return a.length === b.length && b.every((id) => set.has(id));
};

/** Sets of categories each iOS Focus hides. */
export class FocusProfileService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
    private readonly clock: Clock,
  ) {}

  async listFocusProfiles(request: FastifyRequest) {
    const { userId } = this.auth.principalOf(request);
    const rows = await this.db
      .selectFrom('focusProfiles')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .orderBy(sql`lower(name)`)
      .orderBy('id')
      .execute();
    return { items: rows.map(toFocusProfile) };
  }

  async createFocusProfile(
    request: FastifyRequest<{ Body: Schemas['FocusProfileCreate'] }>,
    reply: FastifyReply,
  ) {
    const { userId } = this.auth.principalOf(request);
    const { id, name, hiddenCategoryIds = [], notifyOnActivate = false } = request.body;

    const row = await this.db
      .transaction()
      .execute(async (trx) => {
        await lockUserWrites(trx, userId);
        await assertOwnCategories(trx, userId, hiddenCategoryIds);
        return trx
          .insertInto('focusProfiles')
          .values({
            ...(id === undefined ? {} : { id }),
            userId,
            name,
            hiddenCategoryIds,
            notifyOnActivate,
            fieldClocks: stampFields(this.hlc, ALL_FIELDS),
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'focus_profiles_pkey')) {
          throw conflict('A focus profile with that ID already exists.');
        }
        if (isUniqueViolation(error, 'focus_profiles_live_name')) {
          throw conflict(NAME_TAKEN);
        }
        throw error;
      });
    return reply.code(201).send(toFocusProfile(row));
  }

  async updateFocusProfile(
    request: FastifyRequest<{ Params: IdParams; Body: Schemas['FocusProfilePatch'] }>,
  ) {
    const { userId } = this.auth.principalOf(request);
    const patch = request.body;

    return this.db
      .transaction()
      .execute(async (trx) => {
        await lockUserWrites(trx, userId);
        const current = await this.liveProfile(trx, userId, request.params.id);
        const changes: Updateable<FocusProfilesTable> = {};
        const changed: Array<FocusProfileField> = [];
        if (patch.name !== undefined && patch.name !== current.name) {
          changes.name = patch.name;
          changed.push('name');
        }
        if (
          patch.hiddenCategoryIds !== undefined &&
          !sameMembers(patch.hiddenCategoryIds, current.hiddenCategoryIds)
        ) {
          await assertOwnCategories(trx, userId, patch.hiddenCategoryIds);
          changes.hiddenCategoryIds = patch.hiddenCategoryIds;
          changed.push('hiddenCategoryIds');
        }
        if (
          patch.notifyOnActivate !== undefined &&
          patch.notifyOnActivate !== current.notifyOnActivate
        ) {
          changes.notifyOnActivate = patch.notifyOnActivate;
          changed.push('notifyOnActivate');
        }
        if (changed.length === 0) {
          return toFocusProfile(current);
        }

        const row = await trx
          .updateTable('focusProfiles')
          .set({ ...changes, fieldClocks: stampFields(this.hlc, changed, current.fieldClocks) })
          .where('userId', '=', userId)
          .where('id', '=', current.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        return toFocusProfile(row);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'focus_profiles_live_name')) {
          throw conflict(NAME_TAKEN);
        }
        throw error;
      });
  }

  async deleteFocusProfile(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    await this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await this.liveProfile(trx, userId, request.params.id);
      await trx
        .updateTable('focusProfiles')
        .set({ deletedAt: this.clock() })
        .where('userId', '=', userId)
        .where('id', '=', current.id)
        .execute();
    });
    return reply.code(204).send();
  }

  private async liveProfile(
    trx: Transaction<Database>,
    userId: string,
    id: string,
  ): Promise<FocusProfileRow> {
    const row = await trx
      .selectFrom('focusProfiles')
      .selectAll()
      .where('userId', '=', userId)
      .where('id', '=', id)
      .where('deletedAt', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) {
      throw notFound('focus profile');
    }
    return row;
  }
}

// Postgres can't enforce foreign keys on array elements, so this does. A category deleted later
// stays in the list; clients ignore IDs that don't match a live category.
const assertOwnCategories = async (
  trx: Transaction<Database>,
  userId: string,
  ids: Array<string>,
): Promise<void> => {
  if (ids.length === 0) {
    return;
  }
  const found = await trx
    .selectFrom('categories')
    .select('id')
    .where('userId', '=', userId)
    .where('id', 'in', ids)
    .where('deletedAt', 'is', null)
    .execute();
  if (found.length !== new Set(ids).size) {
    throw badRequest('hiddenCategoryIds includes an ID that is not a category.');
  }
};
