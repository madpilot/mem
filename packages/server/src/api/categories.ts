import type { FastifyReply, FastifyRequest } from 'fastify';
import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Kysely, Selectable, Transaction } from 'kysely';
import pg from 'pg';
import type { CategoriesTable, Database, FieldClocks } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import { emptyCategory } from '../sync/category-delete.js';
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
  'archivedAt',
  'fieldClocks',
  'createdAt',
  'updatedAt',
] as const;

export const toCategory = (row: Pick<CategoryRow, (typeof CATEGORY_COLUMNS)[number]>) =>
  ({
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    position: row.position,
    isInbox: row.isInbox,
    archivedAt: row.archivedAt?.toISOString() ?? null,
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

type ArchivableCategory = Pick<CategoryRow, 'id' | 'parentId' | 'archivedAt'>;

/**
 * The categories that are archived, or sit beneath one that is. A sub-category keeps its own
 * `archivedAt`, so archiving a parent hides the subtree without rewriting it.
 */
export const archivedCategoryIds = (rows: Array<ArchivableCategory>): Set<string> => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const archived = new Set<string>();
  for (const row of rows) {
    const seen = new Set<string>();
    let current: ArchivableCategory | undefined = row;
    while (current !== undefined && !seen.has(current.id)) {
      if (current.archivedAt !== null) {
        archived.add(row.id);
        break;
      }
      seen.add(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
  }
  return archived;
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
        await lockUserWrites(trx, userId);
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
        await lockUserWrites(trx, userId);
        const current = await this.liveCategory(trx, userId, id, notFound('category'));
        const changes: Partial<Pick<CategoryRow, 'name' | 'parentId' | 'position' | 'archivedAt'>> =
          {};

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

        if (patch.archivedAt !== undefined) {
          const archivedAt = patch.archivedAt === null ? null : new Date(patch.archivedAt);
          if (archivedAt !== null && current.isInbox) {
            throw conflict("The Inbox can't be archived.");
          }
          if (archivedAt?.getTime() !== current.archivedAt?.getTime()) {
            changes.archivedAt = archivedAt;
          }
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
      await lockUserWrites(trx, userId);
      const current = await this.liveCategory(trx, userId, id, notFound('category'));
      if (current.isInbox) {
        throw conflict("The Inbox can't be deleted.");
      }
      await emptyCategory(trx, this.hlc, userId, current);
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
