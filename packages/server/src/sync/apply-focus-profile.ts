import { sql } from 'kysely';
import type { Transaction, Updateable } from 'kysely';
import { badRequest } from '../api/problem.js';
import type { Database, FocusProfilesTable } from '../db/schema.js';
import { idTaken, toDate } from './context.js';
import type { PushContext, Schemas } from './context.js';
import { stampFields } from './field-clocks.js';
import { merge } from './merge.js';
import type { FocusProfileRow } from './rows.js';

type Operation = Schemas['FocusProfileOperation'];

const MAX_NAME = 100;

const nameTaken = async (
  trx: Transaction<Database>,
  userId: string,
  name: string,
  exceptId: string,
): Promise<boolean> => {
  const row = await trx
    .selectFrom('focusProfiles')
    .select('id')
    .where('userId', '=', userId)
    .where('deletedAt', 'is', null)
    .where('id', '!=', exceptId)
    .where(sql<string>`lower(name)`, '=', name.toLowerCase())
    .executeTakeFirst();
  return row !== undefined;
};

// Profile names are unique like category names, and clash the same way when two offline devices
// pick the same one. The profile that had the name first keeps it.
const freeName = async (
  trx: Transaction<Database>,
  userId: string,
  name: string,
  exceptId: string,
): Promise<string> => {
  let candidate = name;
  for (let copy = 2; await nameTaken(trx, userId, candidate, exceptId); copy += 1) {
    const suffix = ` (${String(copy)})`;
    candidate = `${name.slice(0, MAX_NAME - suffix.length)}${suffix}`;
  }
  return candidate;
};

// Unlike the REST endpoints, a category deleted on another device is allowed here: the device
// that hid it couldn't know. Clients ignore IDs that don't match a live category.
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
    .execute();
  if (found.length !== new Set(ids).size) {
    throw badRequest('hiddenCategoryIds includes an ID that is not a category.');
  }
};

const create = async (ctx: PushContext, op: Operation): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  if (fields.name === undefined) {
    throw badRequest('A new focus profile needs a name.');
  }
  const hiddenCategoryIds = fields.hiddenCategoryIds ?? [];
  await assertOwnCategories(trx, userId, hiddenCategoryIds);
  const name = await freeName(trx, userId, fields.name, op.id);
  const { clocks } = merge(fields, op.clocks, {});
  await trx
    .insertInto('focusProfiles')
    .values({
      id: op.id,
      userId,
      name,
      hiddenCategoryIds,
      notifyOnActivate: fields.notifyOnActivate ?? false,
      deletedAt: toDate(fields.deletedAt ?? null),
      fieldClocks: name === fields.name ? clocks : stampFields(ctx.hlc, ['name'], clocks),
    })
    .execute();
};

const update = async (ctx: PushContext, op: Operation, current: FocusProfileRow): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  const { accepted, clocks } = merge(fields, op.clocks, current.fieldClocks);
  if (accepted.size === 0) {
    return;
  }
  const changes: Updateable<FocusProfilesTable> = {};
  const restamped: Array<string> = [];
  if (accepted.has('name') && fields.name !== undefined) {
    changes.name = await freeName(trx, userId, fields.name, current.id);
    if (changes.name !== fields.name) {
      restamped.push('name');
    }
  }
  if (accepted.has('hiddenCategoryIds') && fields.hiddenCategoryIds !== undefined) {
    await assertOwnCategories(trx, userId, fields.hiddenCategoryIds);
    changes.hiddenCategoryIds = fields.hiddenCategoryIds;
  }
  if (accepted.has('notifyOnActivate') && fields.notifyOnActivate !== undefined) {
    changes.notifyOnActivate = fields.notifyOnActivate;
  }
  if (accepted.has('deletedAt') && fields.deletedAt !== undefined && fields.deletedAt !== null) {
    changes.deletedAt = new Date(fields.deletedAt);
  }
  await trx
    .updateTable('focusProfiles')
    .set({
      ...changes,
      fieldClocks: restamped.length === 0 ? clocks : stampFields(ctx.hlc, restamped, clocks),
    })
    .where('id', '=', current.id)
    .execute();
};

export const applyFocusProfile = async (ctx: PushContext, op: Operation): Promise<void> => {
  ctx.touched.focusProfiles.add(op.id);
  const current = await ctx.trx
    .selectFrom('focusProfiles')
    .selectAll()
    .where('id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  if (current === undefined) {
    return create(ctx, op);
  }
  if (current.userId !== ctx.userId) {
    throw idTaken('focus profile');
  }
  // Delete wins: once a row is a tombstone, later writes to it are dropped.
  if (current.deletedAt !== null) {
    return;
  }
  return update(ctx, op, current);
};
