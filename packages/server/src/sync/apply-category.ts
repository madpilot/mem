import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Transaction, Updateable } from 'kysely';
import { badRequest } from '../api/problem.js';
import type { CategoriesTable, Database } from '../db/schema.js';
import { idTaken, toDate } from './context.js';
import type { PushContext, Schemas } from './context.js';
import { emptyCategory, liveAncestor } from './category-delete.js';
import { stampFields } from './field-clocks.js';
import { merge } from './merge.js';
import type { CategoryRow } from './rows.js';

type Operation = Schemas['CategoryOperation'];

const MAX_NAME = 100;

const assertValidPosition = (position: string): void => {
  try {
    generateKeyBetween(position, null);
  } catch {
    throw badRequest('position is not a valid fractional index.');
  }
};

const nameTaken = async (
  trx: Transaction<Database>,
  userId: string,
  name: string,
  exceptId: string,
): Promise<boolean> => {
  const row = await trx
    .selectFrom('categories')
    .select('id')
    .where('userId', '=', userId)
    .where('deletedAt', 'is', null)
    .where('id', '!=', exceptId)
    .where(sql<string>`lower(name)`, '=', name.toLowerCase())
    .executeTakeFirst();
  return row !== undefined;
};

/**
 * The name to write: the one asked for, or, if a live category already has it, the first free
 * "<name> (2)", "<name> (3)" and so on. The category that had the name first keeps it.
 */
export const freeCategoryName = async (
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

const endOfSiblings = async (
  trx: Transaction<Database>,
  userId: string,
  parentId: string | null,
): Promise<string> => {
  const last = await trx
    .selectFrom('categories')
    .select(sql<string | null>`max(position COLLATE "C")`.as('position'))
    .where('userId', '=', userId)
    .where('deletedAt', 'is', null)
    .where((eb) => (parentId === null ? eb('parentId', 'is', null) : eb('parentId', '=', parentId)))
    .executeTakeFirst();
  return generateKeyBetween(last?.position ?? null, null);
};

/** Whether `candidate` is `ancestorId` or sits somewhere beneath it. */
const isWithin = async (
  trx: Transaction<Database>,
  userId: string,
  candidate: string,
  ancestorId: string,
): Promise<boolean> => {
  let current: string | null = candidate;
  const seen = new Set<string>();
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) {
      return true;
    }
    seen.add(current);
    const row = await trx
      .selectFrom('categories')
      .select('parentId')
      .where('userId', '=', userId)
      .where('id', '=', current)
      .executeTakeFirst();
    current = row?.parentId ?? null;
  }
  return false;
};

/** The parent to use, or `undefined` to keep the current one, and whether the server chose it. */
type ParentChoice = {
  parentId: string | null | undefined;
  overridden: boolean;
};

// A parent deleted on another device moves the category to that parent's nearest live ancestor,
// where the parent's own children went. A move that would make a cycle is refused, leaving the
// category where it was: the earlier move already won.
const chooseParent = async (
  trx: Transaction<Database>,
  userId: string,
  id: string,
  parentId: string | null,
): Promise<ParentChoice> => {
  if (parentId === null) {
    return { parentId: null, overridden: false };
  }
  const parent = await trx
    .selectFrom('categories')
    .select(['userId', 'deletedAt'])
    .where('id', '=', parentId)
    .executeTakeFirst();
  if (parent?.userId !== userId) {
    throw badRequest('parentId is not a category.');
  }
  if (parent.deletedAt !== null) {
    return { parentId: await liveAncestor(trx, userId, parentId), overridden: true };
  }
  if (await isWithin(trx, userId, parentId, id)) {
    return { parentId: undefined, overridden: true };
  }
  return { parentId, overridden: false };
};

const create = async (ctx: PushContext, op: Operation): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  if (fields.name === undefined) {
    throw badRequest('A new category needs a name.');
  }
  if (fields.position !== undefined) {
    assertValidPosition(fields.position);
  }
  const restamped: Array<string> = [];
  const choice = await chooseParent(trx, userId, op.id, fields.parentId ?? null);
  const parentId = choice.parentId ?? null;
  if (choice.overridden || fields.parentId === undefined) {
    restamped.push('parentId');
  }
  const name = await freeCategoryName(trx, userId, fields.name, op.id);
  if (name !== fields.name) {
    restamped.push('name');
  }
  if (fields.position === undefined) {
    restamped.push('position');
  }
  const { clocks } = merge(fields, op.clocks, {});

  await trx
    .insertInto('categories')
    .values({
      id: op.id,
      userId,
      name,
      parentId,
      position: fields.position ?? (await endOfSiblings(trx, userId, parentId)),
      archivedAt: toDate(fields.archivedAt ?? null),
      deletedAt: toDate(fields.deletedAt ?? null),
      fieldClocks: restamped.length === 0 ? clocks : stampFields(ctx.hlc, restamped, clocks),
    })
    .execute();
};

const update = async (ctx: PushContext, op: Operation, current: CategoryRow): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  const { accepted, clocks } = merge(fields, op.clocks, current.fieldClocks);
  const changes: Updateable<CategoriesTable> = {};
  // Fields where the server kept or chose a value other than the one sent. They get a fresh
  // server stamp, so the device takes the server's value rather than keeping its own.
  const restamped: Array<string> = [];

  if (accepted.has('name') && fields.name !== undefined) {
    if (current.isInbox) {
      restamped.push('name');
    } else {
      changes.name = await freeCategoryName(trx, userId, fields.name, current.id);
      if (changes.name !== fields.name) {
        restamped.push('name');
      }
    }
  }
  if (accepted.has('parentId') && fields.parentId !== undefined) {
    const choice = current.isInbox
      ? { parentId: undefined, overridden: true }
      : await chooseParent(trx, userId, current.id, fields.parentId);
    if (choice.parentId !== undefined) {
      changes.parentId = choice.parentId;
    }
    if (choice.overridden) {
      restamped.push('parentId');
    }
  }
  if (accepted.has('position') && fields.position !== undefined) {
    assertValidPosition(fields.position);
    changes.position = fields.position;
  }
  if (accepted.has('archivedAt') && fields.archivedAt !== undefined) {
    if (current.isInbox) {
      restamped.push('archivedAt');
    } else {
      changes.archivedAt = toDate(fields.archivedAt);
    }
  }
  if (accepted.has('deletedAt') && fields.deletedAt !== undefined && fields.deletedAt !== null) {
    if (current.isInbox) {
      restamped.push('deletedAt');
    } else {
      // The parent the contents move to is the one after this push's own move, if it has one.
      const parentId = changes.parentId === undefined ? current.parentId : changes.parentId;
      const moved = await emptyCategory(trx, ctx.hlc, userId, { id: current.id, parentId });
      for (const id of moved.categories) {
        ctx.touched.categories.add(id);
      }
      for (const id of moved.tasks) {
        ctx.touched.tasks.add(id);
      }
      changes.deletedAt = new Date(fields.deletedAt);
    }
  }

  if (accepted.size === 0) {
    return;
  }
  await trx
    .updateTable('categories')
    .set({
      ...changes,
      fieldClocks: restamped.length === 0 ? clocks : stampFields(ctx.hlc, restamped, clocks),
    })
    .where('id', '=', current.id)
    .execute();
};

export const applyCategory = async (ctx: PushContext, op: Operation): Promise<void> => {
  ctx.touched.categories.add(op.id);
  const current = await ctx.trx
    .selectFrom('categories')
    .selectAll()
    .where('id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  if (current === undefined) {
    return create(ctx, op);
  }
  if (current.userId !== ctx.userId) {
    throw idTaken('category');
  }
  // Delete wins: once a row is a tombstone, later writes to it are dropped.
  if (current.deletedAt !== null) {
    return;
  }
  return update(ctx, op, current);
};
