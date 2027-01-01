import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { stampFields } from './field-clocks.js';
import type { HybridClock } from './hlc.js';

/** The rows a delete moved out of the category. */
export type MovedRows = {
  categories: Array<string>;
  tasks: Array<string>;
};

/** What a category delete needs to know about the category. */
export type DeletedCategory = {
  id: string;
  parentId: string | null;
};

/**
 * The nearest live category at or above `categoryId`, or `null` when there's none. A write aimed
 * at a category another device deleted lands here, which is where that category's own contents
 * went when it was deleted.
 */
export const liveAncestor = async (
  trx: Transaction<Database>,
  userId: string,
  categoryId: string | null,
): Promise<string | null> => {
  let current = categoryId;
  const seen = new Set<string>();
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    const row = await trx
      .selectFrom('categories')
      .select(['parentId', 'deletedAt'])
      .where('userId', '=', userId)
      .where('id', '=', current)
      .executeTakeFirst();
    if (row === undefined) {
      return null;
    }
    if (row.deletedAt === null) {
      return current;
    }
    current = row.parentId;
  }
  return null;
};

const inboxId = async (trx: Transaction<Database>, userId: string): Promise<string> => {
  const inbox = await trx
    .selectFrom('categories')
    .select('id')
    .where('userId', '=', userId)
    .where('isInbox', '=', true)
    .executeTakeFirstOrThrow();
  return inbox.id;
};

/**
 * Empties a category that's being deleted: its tasks, open and completed, move to its parent, or
 * to the Inbox for a top-level category, and its child categories move up one level, after their
 * new siblings. Every moved row gets a server stamp, so devices take the move over their own.
 *
 * Returns the IDs of the rows it moved. The caller tombstones the category itself.
 */
export const emptyCategory = async (
  trx: Transaction<Database>,
  hlc: HybridClock,
  userId: string,
  category: DeletedCategory,
): Promise<MovedRows> => {
  const taskTarget = category.parentId ?? (await inboxId(trx, userId));

  const tasks = await trx
    .selectFrom('tasks')
    .select(['id', 'fieldClocks'])
    .where('userId', '=', userId)
    .where('categoryId', '=', category.id)
    .where('deletedAt', 'is', null)
    .forUpdate()
    .execute();
  for (const task of tasks) {
    await trx
      .updateTable('tasks')
      .set({
        categoryId: taskTarget,
        fieldClocks: stampFields(hlc, ['categoryId'], task.fieldClocks),
      })
      .where('id', '=', task.id)
      .execute();
  }

  const children = await trx
    .selectFrom('categories')
    .select(['id', 'fieldClocks'])
    .where('userId', '=', userId)
    .where('parentId', '=', category.id)
    .where('deletedAt', 'is', null)
    .orderBy(sql`position COLLATE "C"`)
    .orderBy('id')
    .forUpdate()
    .execute();
  // Appended in their old order, so a moved group stays together rather than interleaving with
  // positions that were only ever meant to order it among its old siblings.
  let last = await lastSiblingPosition(trx, userId, category.parentId);
  for (const child of children) {
    const position = generateKeyBetween(last, null);
    last = position;
    await trx
      .updateTable('categories')
      .set({
        parentId: category.parentId,
        position,
        fieldClocks: stampFields(hlc, ['parentId', 'position'], child.fieldClocks),
      })
      .where('id', '=', child.id)
      .execute();
  }

  return { categories: children.map((child) => child.id), tasks: tasks.map((task) => task.id) };
};

const lastSiblingPosition = async (
  trx: Transaction<Database>,
  userId: string,
  parentId: string | null,
): Promise<string | null> => {
  const last = await trx
    .selectFrom('categories')
    .select(sql<string | null>`max(position COLLATE "C")`.as('position'))
    .where('userId', '=', userId)
    .where('deletedAt', 'is', null)
    .where((eb) => (parentId === null ? eb('parentId', 'is', null) : eb('parentId', '=', parentId)))
    .executeTakeFirst();
  return last?.position ?? null;
};
