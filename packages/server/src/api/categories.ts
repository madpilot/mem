import type { FastifyReply, FastifyRequest } from 'fastify';
import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Kysely, Selectable, Transaction } from 'kysely';
import pg from 'pg';
import type { CategoriesTable, Database, FieldClocks } from '../db/schema.js';
import type { HybridClock } from '../sync/hlc.js';
import type { Authenticator } from './authenticate.js';
import type { components } from './generated/schema.js';
import { ApiError, badRequest, conflict, notFound } from './problem.js';

type Schemas = components['schemas'];
type CategoryRow = Selectable<CategoriesTable>;
type IdParams = { id: string };

const CATEGORY_COLUMNS = [
  'id',
  'name',
  'parentId',
  'position',
  'isInbox',
  'fieldClocks',
  'createdAt',
  'updatedAt',
] as const;

const toCategory = (row: Pick<CategoryRow, (typeof CATEGORY_COLUMNS)[number]>) =>
  ({
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    position: row.position,
    isInbox: row.isInbox,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }) satisfies Schemas['Category'];

/** Orders siblings by position, then ID so equal positions from two offline devices still sort. */
const bySiblingOrder = (a: CategoryRow, b: CategoryRow): number => {
  if (a.position !== b.position) {
    return a.position < b.position ? -1 : 1;
  }
  return a.id < b.id ? -1 : 1;
};

/** Depth-first, siblings by position, with the Inbox first. */
export const inTreeOrder = (rows: Array<CategoryRow>): Array<CategoryRow> => {
  const children = new Map<string | null, Array<CategoryRow>>();
  for (const row of rows) {
    const siblings = children.get(row.parentId) ?? [];
    siblings.push(row);
    children.set(row.parentId, siblings);
  }

  const ordered: Array<CategoryRow> = [];
  const visit = (parentId: string | null) => {
    const siblings = [...(children.get(parentId) ?? [])].sort(bySiblingOrder);
    for (const row of siblings) {
      ordered.push(row);
      visit(row.id);
    }
  };
  const inbox = rows.find((row) => row.isInbox);
  if (inbox !== undefined) {
    ordered.push(inbox);
  }
  const roots = (children.get(null) ?? []).filter((row) => !row.isInbox).sort(bySiblingOrder);
  for (const root of roots) {
    ordered.push(root);
    visit(root.id);
  }
  return ordered;
};

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  error instanceof pg.DatabaseError && error.code === '23505' && error.constraint === constraint;

const NAME_TAKEN = 'A category with that name already exists.';

const assertValidPosition = (position: string): void => {
  try {
    generateKeyBetween(position, null);
  } catch {
    throw badRequest('position is not a valid fractional index.');
  }
};

// Keeps advisory locks taken here apart from any other use of the two-key form.
const CATEGORY_TREE_LOCK = 7_301_002;

// Every write to a user's categories takes this first. Locking rows instead, a move of A under B
// racing a move of B under A each lock one row and wait on the other, and Postgres aborts one as
// a deadlock: a 500 instead of the 409 the cycle check gives. One user's writes are rare enough
// that running them one at a time costs nothing.
const lockTree = async (trx: Transaction<Database>, userId: string): Promise<void> => {
  await sql`SELECT pg_advisory_xact_lock(${CATEGORY_TREE_LOCK}, hashtext(${userId}))`.execute(trx);
};

/** The categories endpoints. */
export class CategoryService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
  ) {}

  async listCategories(request: FastifyRequest) {
    const { userId } = this.auth.principalOf(request);
    const rows = await this.db
      .selectFrom('categories')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .execute();
    return { items: inTreeOrder(rows).map(toCategory) } satisfies Schemas['CategoryList'];
  }

  async createCategory(
    request: FastifyRequest<{ Body: Schemas['CategoryCreate'] }>,
    reply: FastifyReply,
  ) {
    const { userId } = this.auth.principalOf(request);
    const { id, name, parentId = null, position } = request.body;
    if (position !== undefined) {
      assertValidPosition(position);
    }

    const row = await this.db
      .transaction()
      .execute(async (trx) => {
        await lockTree(trx, userId);
        await this.assertNameFree(trx, userId, name, null);
        if (parentId !== null) {
          await this.liveCategory(trx, userId, parentId, badRequest('parentId is not a category.'));
        }
        const stamp = this.hlc.tick();
        return trx
          .insertInto('categories')
          .values({
            ...(id === undefined ? {} : { id }),
            userId,
            name,
            parentId,
            position: position ?? (await this.endOfSiblings(trx, userId, parentId)),
            fieldClocks: { name: stamp, parentId: stamp, position: stamp },
          })
          .returning(CATEGORY_COLUMNS)
          .executeTakeFirstOrThrow();
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'categories_pkey')) {
          throw conflict('A category with that ID already exists.');
        }
        if (isUniqueViolation(error, 'categories_live_name')) {
          throw conflict(NAME_TAKEN);
        }
        throw error;
      });

    return reply.code(201).send(toCategory(row));
  }

  async updateCategory(
    request: FastifyRequest<{ Params: IdParams; Body: Schemas['CategoryPatch'] }>,
  ) {
    const { userId } = this.auth.principalOf(request);
    const { id } = request.params;
    const patch = request.body;
    if (patch.position !== undefined) {
      assertValidPosition(patch.position);
    }

    const row = await this.db
      .transaction()
      .execute(async (trx) => {
        await lockTree(trx, userId);
        const current = await this.liveCategory(trx, userId, id, notFound('category'));
        const changes: Partial<Pick<CategoryRow, 'name' | 'parentId' | 'position'>> = {};

        if (patch.name !== undefined && patch.name !== current.name) {
          if (current.isInbox) {
            throw conflict("The Inbox can't be renamed.");
          }
          await this.assertNameFree(trx, userId, patch.name, id);
          changes.name = patch.name;
        }

        if (patch.parentId !== undefined && patch.parentId !== current.parentId) {
          if (current.isInbox) {
            throw conflict("The Inbox can't be moved.");
          }
          if (patch.parentId !== null) {
            await this.assertNotDescendant(trx, userId, id, patch.parentId);
          }
          changes.parentId = patch.parentId;
          changes.position =
            patch.position ?? (await this.endOfSiblings(trx, userId, patch.parentId));
        } else if (patch.position !== undefined) {
          changes.position = patch.position;
        }

        if (Object.keys(changes).length === 0) {
          return current;
        }
        const stamp = this.hlc.tick(Object.values(current.fieldClocks));
        const fieldClocks: FieldClocks = { ...current.fieldClocks };
        for (const field of Object.keys(changes)) {
          fieldClocks[field] = stamp;
        }
        return trx
          .updateTable('categories')
          .set({ ...changes, fieldClocks })
          .where('userId', '=', userId)
          .where('id', '=', id)
          .returning(CATEGORY_COLUMNS)
          .executeTakeFirstOrThrow();
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'categories_live_name')) {
          throw conflict(NAME_TAKEN);
        }
        throw error;
      });

    return toCategory(row);
  }

  async deleteCategory(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    const { id } = request.params;

    await this.db.transaction().execute(async (trx) => {
      await lockTree(trx, userId);
      const current = await this.liveCategory(trx, userId, id, notFound('category'));
      if (current.isInbox) {
        throw conflict("The Inbox can't be deleted.");
      }
      // Until issue #1 decides what deleting a non-empty category should do, it's refused.
      const child = await trx
        .selectFrom('categories')
        .select('id')
        .where('userId', '=', userId)
        .where('parentId', '=', id)
        .where('deletedAt', 'is', null)
        .executeTakeFirst();
      const openTask = await trx
        .selectFrom('tasks')
        .select('id')
        .where('userId', '=', userId)
        .where('categoryId', '=', id)
        .where('deletedAt', 'is', null)
        .where('completedAt', 'is', null)
        .executeTakeFirst();
      if (child !== undefined || openTask !== undefined) {
        throw conflict('Only a category with no open tasks or child categories can be deleted.');
      }
      await trx
        .updateTable('categories')
        .set({ deletedAt: new Date() })
        .where('userId', '=', userId)
        .where('id', '=', id)
        .execute();
    });

    return reply.code(204).send();
  }

  private async liveCategory(
    trx: Transaction<Database>,
    userId: string,
    id: string,
    missing: ApiError,
  ): Promise<CategoryRow> {
    const row = await trx
      .selectFrom('categories')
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
  }

  private async assertNameFree(
    trx: Transaction<Database>,
    userId: string,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    let query = trx
      .selectFrom('categories')
      .select('id')
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .where((eb) => eb(eb.fn('lower', ['name']), '=', name.toLowerCase()));
    if (exceptId !== null) {
      query = query.where('id', '!=', exceptId);
    }
    if ((await query.executeTakeFirst()) !== undefined) {
      throw conflict(NAME_TAKEN);
    }
  }

  // Walks up from the new parent. Reaching the category being moved means the move would make it
  // its own ancestor.
  private async assertNotDescendant(
    trx: Transaction<Database>,
    userId: string,
    id: string,
    newParentId: string,
  ): Promise<void> {
    let cursor: string | null = newParentId;
    const seen = new Set<string>();
    while (cursor !== null) {
      if (cursor === id) {
        throw conflict('A category cannot be moved inside itself.');
      }
      if (seen.has(cursor)) {
        return;
      }
      seen.add(cursor);
      const parent = await this.liveCategory(
        trx,
        userId,
        cursor,
        badRequest('parentId is not a category.'),
      );
      cursor = parent.parentId;
    }
  }

  private async endOfSiblings(
    trx: Transaction<Database>,
    userId: string,
    parentId: string | null,
  ): Promise<string> {
    const last = await trx
      .selectFrom('categories')
      // Fractional-index keys compare byte by byte. A locale collation would misplace them.
      .select((eb) => eb.fn.max<string | null>(sql<string>`position COLLATE "C"`).as('position'))
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .where((eb) =>
        parentId === null ? eb('parentId', 'is', null) : eb('parentId', '=', parentId),
      )
      .executeTakeFirst();
    return generateKeyBetween(last?.position ?? null, null);
  }
}
