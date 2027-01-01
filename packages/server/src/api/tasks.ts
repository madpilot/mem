import { DateKind, parse } from '@mem/parser';
import type {
  ParseInput,
  TaskDate as ParsedDate,
  TaskDraft as TaskDraftFromText,
} from '@mem/parser';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Kysely, Selectable, SqlBool, Transaction, Updateable } from 'kysely';
import pg from 'pg';
import type { Clock } from '../auth/interactions.js';
import type { Database, FieldClocks, TasksTable } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import type { HybridClock } from '../sync/hlc.js';
import { toAlarm } from './alarm-view.js';
import type { Authenticator } from './authenticate.js';
import { archivedCategoryIds, inTreeOrder } from './categories.js';
import { fromDateColumns, toDateColumns } from './dates.js';
import type { components, operations } from './generated/schema.js';
import { ApiError, badRequest, conflict, notFound } from './problem.js';

type Schemas = components['schemas'];
type Task = Schemas['Task'];
type TaskDate = Schemas['TaskDate'];
type TaskRow = Selectable<TasksTable>;
type Executor = Kysely<Database> | Transaction<Database>;
type RefParams = { id: string };
type TodayQuery = operations['getToday']['parameters']['query'];
type ListQuery = NonNullable<operations['listTasks']['parameters']['query']>;
type CompleteQuery = NonNullable<operations['completeTask']['parameters']['query']>;

/** Fields a task's field clocks track, named as the API names them. */
type ClockedField =
  | 'title'
  | 'notes'
  | 'categoryId'
  | 'parentTaskId'
  | 'priority'
  | 'position'
  | 'doDate'
  | 'deadline'
  | 'completedAt';

/** Every field a new task sets. `completedAt` is stamped when the task is first completed. */
const ALL_FIELDS: Array<ClockedField> = [
  'title',
  'notes',
  'categoryId',
  'parentTaskId',
  'priority',
  'position',
  'doDate',
  'deadline',
];

const DEFAULT_PRIORITY = 3;
const DEFAULT_LIMIT = 100;
const MIN_SHORT_ID = 6;
const FULL_ID_LENGTH = 36;

const UNKNOWN_CATEGORY = badRequest('categoryId is not a category.');
const UNKNOWN_PARENT = badRequest('parentTaskId is not a task.');
const NESTED_PARENT = badRequest('parentTaskId is a sub-task. Sub-tasks go one level deep.');
const HAS_SUBTASKS = badRequest("A task with sub-tasks can't become a sub-task.");
const SUBTASK_CATEGORY = badRequest(
  'A sub-task moves with its parent. Set parentTaskId to null to move it on its own.',
);

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  error instanceof pg.DatabaseError && error.code === '23505' && error.constraint === constraint;

const assertValidPosition = (position: string): void => {
  try {
    generateKeyBetween(position, null);
  } catch {
    throw badRequest('position is not a valid fractional index.');
  }
};

export const fromParsedDate = (date: ParsedDate | null): TaskDate | null => {
  if (date === null) {
    return null;
  }
  switch (date.kind) {
    case DateKind.FloatingDate:
      return { kind: 'floatingDate', date: date.date };
    case DateKind.FloatingDateTime:
      return { kind: 'floatingDateTime', date: date.date, time: date.time };
    case DateKind.Instant:
      return { kind: 'instant', instant: date.instant };
  }
};

/** The length of the common prefix of two strings. */
const sharedPrefix = (a: string, b: string): number => {
  let length = 0;
  while (length < a.length && a[length] === b[length]) {
    length += 1;
  }
  return length;
};

/**
 * The shortest prefix of each ID, at least 6 characters, that no other ID starts with. In sorted
 * order, the IDs sharing the most with any one ID are its neighbours.
 */
const shortIds = (ids: Array<string>): Map<string, string> => {
  const sorted = [...ids].sort();
  const result = new Map<string, string>();
  sorted.forEach((id, index) => {
    const before = index > 0 ? sharedPrefix(id, sorted[index - 1] ?? '') : 0;
    const after = index < sorted.length - 1 ? sharedPrefix(id, sorted[index + 1] ?? '') : 0;
    result.set(id, id.slice(0, Math.max(MIN_SHORT_ID, before + 1, after + 1)));
  });
  return result;
};

const parseOrRefuse = (input: ParseInput): TaskDraftFromText => {
  try {
    return parse(input);
  } catch (error) {
    if (error instanceof RangeError) {
      throw badRequest('inputTz is not a time zone this server recognises.');
    }
    throw error;
  }
};

const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/** A position in a task list, so the next page starts after it. */
type OpenCursor = { priority: number; position: string; id: string };
type CompletedCursor = { completedAt: string; id: string };

const encodeCursor = (value: OpenCursor | CompletedCursor): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

const decodeCursor = (cursor: string): unknown => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badRequest('cursor is not one this server issued.');
  }
};

const isOpenCursor = (value: unknown): value is OpenCursor =>
  typeof value === 'object' &&
  value !== null &&
  'priority' in value &&
  typeof value.priority === 'number' &&
  'position' in value &&
  typeof value.position === 'string' &&
  'id' in value &&
  typeof value.id === 'string';

const isCompletedCursor = (value: unknown): value is CompletedCursor =>
  typeof value === 'object' &&
  value !== null &&
  'completedAt' in value &&
  typeof value.completedAt === 'string' &&
  'id' in value &&
  typeof value.id === 'string';

/** Finds a live task by full ID or by a unique prefix of at least 6 characters. */
export const findTask = async (
  executor: Executor,
  userId: string,
  ref: string,
  forUpdate = false,
): Promise<TaskRow> => {
  let query = executor
    .selectFrom('tasks')
    .selectAll()
    .where('userId', '=', userId)
    .where('deletedAt', 'is', null)
    .limit(2);
  query =
    ref.length === FULL_ID_LENGTH
      ? query.where('id', '=', ref)
      : query.where(sql<string>`id::text`, 'like', `${ref}%`);
  if (forUpdate) {
    query = query.forUpdate();
  }
  const rows = await query.execute();
  const [row] = rows;
  if (row === undefined) {
    throw notFound('task');
  }
  if (rows.length > 1) {
    throw conflict('More than one task starts with that ID. Use more characters.');
  }
  return row;
};

/** The task endpoints and the Today list. */
export class TaskService {
  private timeZones: Promise<Set<string>> | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
    private readonly clock: Clock,
  ) {}

  async getToday(request: FastifyRequest<{ Querystring: TodayQuery }>) {
    const { userId } = this.auth.principalOf(request);
    const { tz } = request.query;
    await this.assertTimeZone(tz);

    const today = sql<string>`(${this.clock()}::timestamptz AT TIME ZONE ${tz})::date`;
    const localDate = (date: 'doDate' | 'deadlineDate', instant: 'doInstant' | 'deadlineInstant') =>
      sql<string>`coalesce(${sql.ref(date)}, (${sql.ref(instant)} AT TIME ZONE ${tz})::date)`;
    const due = (date: 'doDate' | 'deadlineDate', instant: 'doInstant' | 'deadlineInstant') =>
      sql<SqlBool>`coalesce(${localDate(date, instant)} <= ${today}, false)`;
    const overdue = sql<boolean>`coalesce(${localDate('doDate', 'doInstant')} < ${today}, false)
      OR coalesce(${localDate('deadlineDate', 'deadlineInstant')} < ${today}, false)`;

    const rows = await this.db
      .selectFrom('tasks')
      .selectAll()
      .select(overdue.as('overdue'))
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .where('completedAt', 'is', null)
      .where((eb) => eb.or([due('doDate', 'doInstant'), due('deadlineDate', 'deadlineInstant')]))
      .execute();
    const { date } = await sql<{ date: string }>`SELECT ${today}::text AS date`
      .execute(this.db)
      .then((result) => result.rows[0] ?? { date: '' });

    const categories = await this.db
      .selectFrom('categories')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .execute();
    const archived = archivedCategoryIds(categories);
    const treeIndex = new Map(inTreeOrder(categories).map((row, index) => [row.id, index]));
    const rank = (row: TaskRow) => treeIndex.get(row.categoryId) ?? Number.MAX_SAFE_INTEGER;
    const shown = rows.filter((row) => !archived.has(row.categoryId));
    shown.sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      if (rank(a) !== rank(b)) {
        return rank(a) - rank(b);
      }
      if (a.position !== b.position) {
        return a.position < b.position ? -1 : 1;
      }
      return a.id < b.id ? -1 : 1;
    });

    const tasks = await this.present(this.db, userId, shown);
    return {
      date,
      tasks: tasks.map((task, index) => ({ ...task, overdue: shown[index]?.overdue ?? false })),
    } satisfies Schemas['TodayList'];
  }

  async listTasks(request: FastifyRequest<{ Querystring: ListQuery }>) {
    const { userId } = this.auth.principalOf(request);
    const { category, parent, status = 'open', q, cursor, limit = DEFAULT_LIMIT } = request.query;

    let query = this.db
      .selectFrom('tasks')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .limit(limit + 1);
    if (category !== undefined) {
      query = query.where('categoryId', '=', category);
    }
    if (parent !== undefined) {
      query = query.where('parentTaskId', '=', parent);
    }
    if (q !== undefined) {
      const pattern = `%${escapeLike(q)}%`;
      query = query.where((eb) =>
        eb.or([eb('title', 'ilike', pattern), eb('notes', 'ilike', pattern)]),
      );
    }

    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (status === 'open') {
      query = query
        .where('completedAt', 'is', null)
        .orderBy('priority')
        .orderBy(sql`position COLLATE "C"`)
        .orderBy('id');
      if (after !== undefined) {
        if (!isOpenCursor(after)) {
          throw badRequest('cursor is not one this server issued.');
        }
        query = query.where(
          sql<SqlBool>`(priority, position COLLATE "C", id) > (${after.priority}, ${after.position} COLLATE "C", ${after.id}::uuid)`,
        );
      }
    } else {
      query = query
        .where('completedAt', 'is not', null)
        .orderBy('completedAt', 'desc')
        .orderBy('id', 'desc');
      if (after !== undefined) {
        if (!isCompletedCursor(after)) {
          throw badRequest('cursor is not one this server issued.');
        }
        query = query.where(
          sql<SqlBool>`(completed_at, id) < (${after.completedAt}::timestamptz, ${after.id}::uuid)`,
        );
      }
    }

    const rows = await query.execute();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const hasMore = rows.length > limit && last !== undefined;
    let nextCursor: string | null = null;
    if (hasMore && status === 'open') {
      nextCursor = encodeCursor({ priority: last.priority, position: last.position, id: last.id });
    } else if (hasMore && last.completedAt !== null) {
      nextCursor = encodeCursor({ completedAt: last.completedAt.toISOString(), id: last.id });
    }
    return {
      items: await this.present(this.db, userId, page),
      nextCursor,
    } satisfies Schemas['TaskPage'];
  }

  async getTask(request: FastifyRequest<{ Params: RefParams }>) {
    const { userId } = this.auth.principalOf(request);
    const row = await findTask(this.db, userId, request.params.id);
    return this.presentOne(this.db, userId, row);
  }

  async createTask(request: FastifyRequest<{ Body: Schemas['TaskCreate'] }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    const body = request.body;

    const task = await this.db
      .transaction()
      .execute(async (trx) => {
        await lockUserWrites(trx, userId);
        const draft =
          'rawInput' in body
            ? await this.parseRaw(trx, userId, body)
            : await this.structured(trx, userId, body);
        await this.lockLiveCategory(trx, userId, draft.categoryId);
        const stamp = this.hlc.tick();
        const position =
          draft.position ??
          (draft.parentTaskId === null
            ? await this.endOfGroup(trx, userId, draft.categoryId, draft.priority)
            : await this.endOfSiblings(trx, userId, draft.parentTaskId));
        const fieldClocks: FieldClocks = {};
        for (const field of draft.clocked) {
          fieldClocks[field] = stamp;
        }
        const doDate = toDateColumns(draft.doDate);
        const deadline = toDateColumns(draft.deadline);
        const row = await trx
          .insertInto('tasks')
          .values({
            ...(body.id === undefined ? {} : { id: body.id }),
            userId,
            categoryId: draft.categoryId,
            parentTaskId: draft.parentTaskId,
            title: draft.title,
            notes: draft.notes,
            priority: draft.priority,
            position,
            doDate: doDate.date,
            doTime: doDate.time,
            doInstant: doDate.instant,
            deadlineDate: deadline.date,
            deadlineTime: deadline.time,
            deadlineInstant: deadline.instant,
            rawInput: draft.rawInput,
            inputAt: draft.inputAt,
            inputTz: draft.inputTz,
            fieldClocks,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return this.presentOne(trx, userId, row);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'tasks_pkey')) {
          throw conflict('A task with that ID already exists.');
        }
        throw error;
      });

    return reply.code(201).send(task);
  }

  async updateTask(request: FastifyRequest<{ Params: RefParams; Body: Schemas['TaskPatch'] }>) {
    const { userId } = this.auth.principalOf(request);
    const patch = request.body;
    if (patch.position !== undefined) {
      assertValidPosition(patch.position);
    }

    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await findTask(trx, userId, request.params.id, true);
      const changed = new Set<ClockedField>();
      const changes: Updateable<TasksTable> = {};

      if (patch.title !== undefined && patch.title !== current.title) {
        changes.title = patch.title;
        changed.add('title');
      }
      if (patch.notes !== undefined && patch.notes !== current.notes) {
        changes.notes = patch.notes;
        changed.add('notes');
      }
      const parentTaskId =
        patch.parentTaskId === undefined ? current.parentTaskId : patch.parentTaskId;
      let categoryId = patch.categoryId ?? current.categoryId;
      if (parentTaskId !== current.parentTaskId) {
        changes.parentTaskId = parentTaskId;
        changed.add('parentTaskId');
      }
      if (parentTaskId !== null) {
        if (changed.has('parentTaskId')) {
          if (await this.hasSubTasks(trx, userId, current.id)) {
            throw HAS_SUBTASKS;
          }
          categoryId = (await this.lockParent(trx, userId, current.id, parentTaskId)).categoryId;
        } else if (categoryId !== current.categoryId) {
          throw SUBTASK_CATEGORY;
        }
      }
      if (categoryId !== current.categoryId) {
        await this.lockLiveCategory(trx, userId, categoryId);
        changes.categoryId = categoryId;
        changed.add('categoryId');
      }
      const priority = patch.priority ?? current.priority;
      if (priority !== current.priority) {
        changes.priority = priority;
        changed.add('priority');
      }
      // A task that changes group goes to the end of its new one unless the client placed it.
      // Sub-tasks are ordered among their siblings whatever their priority.
      if (patch.position !== undefined && patch.position !== current.position) {
        changes.position = patch.position;
        changed.add('position');
      } else if (parentTaskId !== null && changed.has('parentTaskId')) {
        changes.position = await this.endOfSiblings(trx, userId, parentTaskId);
        changed.add('position');
      } else if (
        parentTaskId === null &&
        (changed.has('parentTaskId') || changed.has('categoryId') || changed.has('priority'))
      ) {
        changes.position = await this.endOfGroup(trx, userId, categoryId, priority);
        changed.add('position');
      }
      if (patch.doDate !== undefined) {
        const doDate = toDateColumns(patch.doDate);
        Object.assign(changes, {
          doDate: doDate.date,
          doTime: doDate.time,
          doInstant: doDate.instant,
        });
        changed.add('doDate');
      }
      if (patch.deadline !== undefined) {
        const deadline = toDateColumns(patch.deadline);
        Object.assign(changes, {
          deadlineDate: deadline.date,
          deadlineTime: deadline.time,
          deadlineInstant: deadline.instant,
        });
        changed.add('deadline');
      }

      if (changed.has('categoryId')) {
        await this.updateSubTasks(trx, userId, current.id, { categoryId }, ['categoryId']);
      }
      return this.write(trx, userId, current, changes, changed);
    });
  }

  async completeTask(request: FastifyRequest<{ Params: RefParams; Querystring: CompleteQuery }>) {
    const { userId } = this.auth.principalOf(request);
    const { subtasks = false } = request.query;
    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await findTask(trx, userId, request.params.id, true);
      const completedAt = this.clock();
      if (subtasks) {
        await this.updateSubTasks(trx, userId, current.id, { completedAt }, ['completedAt'], true);
      }
      if (current.completedAt !== null) {
        return this.presentOne(trx, userId, current);
      }
      return this.write(trx, userId, current, { completedAt }, new Set(['completedAt']));
    });
  }

  async reopenTask(request: FastifyRequest<{ Params: RefParams }>) {
    const { userId } = this.auth.principalOf(request);
    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await findTask(trx, userId, request.params.id, true);
      if (current.completedAt === null) {
        return this.presentOne(trx, userId, current);
      }
      return this.write(trx, userId, current, { completedAt: null }, new Set(['completedAt']));
    });
  }

  async deleteTask(request: FastifyRequest<{ Params: RefParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    await this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await findTask(trx, userId, request.params.id, true);
      const deletedAt = this.clock();
      // Its sub-tasks go with it, and every alarm on them becomes a tombstone too, so devices
      // stop scheduling them.
      const deleted = await trx
        .updateTable('tasks')
        .set({ deletedAt })
        .where('userId', '=', userId)
        .where('deletedAt', 'is', null)
        .where((eb) => eb.or([eb('id', '=', current.id), eb('parentTaskId', '=', current.id)]))
        .returning('id')
        .execute();
      await trx
        .updateTable('alarms')
        .set({ deletedAt })
        .where('userId', '=', userId)
        .where(
          'taskId',
          'in',
          deleted.map((row) => row.id),
        )
        .where('deletedAt', 'is', null)
        .execute();
    });
    return reply.code(204).send();
  }

  private async write(
    trx: Transaction<Database>,
    userId: string,
    current: TaskRow,
    changes: Updateable<TasksTable>,
    changed: Set<ClockedField>,
  ): Promise<Task> {
    if (changed.size === 0) {
      return this.presentOne(trx, userId, current);
    }
    const stamp = this.hlc.tick(Object.values(current.fieldClocks));
    const fieldClocks: FieldClocks = { ...current.fieldClocks };
    for (const field of changed) {
      fieldClocks[field] = stamp;
    }
    const row = await trx
      .updateTable('tasks')
      .set({ ...changes, fieldClocks })
      .where('userId', '=', userId)
      .where('id', '=', current.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.presentOne(trx, userId, row);
  }

  private async presentOne(executor: Executor, userId: string, row: TaskRow): Promise<Task> {
    const [task] = await this.present(executor, userId, [row]);
    if (task === undefined) {
      throw new ApiError(500, 'The task could not be read back.');
    }
    return task;
  }

  /** Adds each task's alarms and short ID. */
  private async present(
    executor: Executor,
    userId: string,
    rows: Array<TaskRow>,
  ): Promise<Array<Task>> {
    if (rows.length === 0) {
      return [];
    }
    const alarms = await executor
      .selectFrom('alarms')
      .selectAll()
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .where(
        'taskId',
        'in',
        rows.map((row) => row.id),
      )
      .orderBy('id')
      .execute();
    const liveIds = await executor
      .selectFrom('tasks')
      .select('id')
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .execute();
    const prefixes = shortIds(liveIds.map((task) => task.id));

    return rows.map((row) => ({
      id: row.id,
      shortId: prefixes.get(row.id) ?? row.id,
      categoryId: row.categoryId,
      parentTaskId: row.parentTaskId,
      title: row.title,
      notes: row.notes,
      priority: row.priority,
      position: row.position,
      doDate: fromDateColumns(row.doDate, row.doTime, row.doInstant),
      deadline: fromDateColumns(row.deadlineDate, row.deadlineTime, row.deadlineInstant),
      completedAt: row.completedAt?.toISOString() ?? null,
      // Reserved for recurrence. Always null until it's built.
      recurrenceRule: null,
      recurrenceBasis: null,
      needsParse: row.needsParse,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      alarms: alarms.filter((alarm) => alarm.taskId === row.id).map(toAlarm),
    }));
  }

  private async structured(
    trx: Transaction<Database>,
    userId: string,
    body: Schemas['StructuredTaskCreate'],
  ): Promise<TaskDraft> {
    if (body.position !== undefined) {
      assertValidPosition(body.position);
    }
    const parentTaskId = body.parentTaskId ?? null;
    // A sub-task lives in its parent's category, whatever the body asked for.
    const categoryId =
      parentTaskId === null
        ? (body.categoryId ?? (await this.inboxId(trx, userId)))
        : (await this.lockParent(trx, userId, body.id ?? null, parentTaskId)).categoryId;
    return {
      title: body.title,
      notes: body.notes ?? null,
      categoryId,
      parentTaskId,
      priority: body.priority ?? DEFAULT_PRIORITY,
      position: body.position ?? null,
      doDate: body.doDate ?? null,
      deadline: body.deadline ?? null,
      rawInput: null,
      inputAt: null,
      inputTz: null,
      clocked: ALL_FIELDS,
    };
  }

  // Parsed straight away. The Watch sends raw input because it can't run the parser; the server
  // can, with the instant and time zone the text was entered in.
  private async parseRaw(
    trx: Transaction<Database>,
    userId: string,
    body: Schemas['RawTaskCreate'],
  ): Promise<TaskDraft> {
    const categories = await trx
      .selectFrom('categories')
      .select(['id', 'name', 'parentId', 'archivedAt'])
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .execute();
    const archived = archivedCategoryIds(categories);
    const parsed = parseOrRefuse({
      text: body.rawInput,
      now: new Date(body.inputAt),
      tz: body.inputTz,
      categories: categories.filter((row) => !archived.has(row.id)),
    });
    const title = parsed.title.trim();
    return {
      // A line of only tokens parses to an empty title. Keeping the text loses nothing.
      title: title === '' ? body.rawInput : title,
      notes: null,
      categoryId: parsed.categoryId ?? (await this.inboxId(trx, userId)),
      parentTaskId: null,
      priority: parsed.priority,
      position: null,
      doDate: fromParsedDate(parsed.doDate),
      deadline: fromParsedDate(parsed.deadline),
      rawInput: body.rawInput,
      inputAt: body.inputAt,
      inputTz: body.inputTz,
      clocked: ALL_FIELDS,
    };
  }

  private async inboxId(executor: Executor, userId: string): Promise<string> {
    const inbox = await executor
      .selectFrom('categories')
      .select('id')
      .where('userId', '=', userId)
      .where('isInbox', '=', true)
      .executeTakeFirstOrThrow();
    return inbox.id;
  }

  // Locked FOR SHARE until the transaction ends: deleting a category locks it FOR UPDATE and then
  // checks for open tasks, so a task created at the same moment can't end up in a deleted category.
  private async lockLiveCategory(
    trx: Transaction<Database>,
    userId: string,
    categoryId: string,
  ): Promise<void> {
    const category = await trx
      .selectFrom('categories')
      .select('id')
      .where('userId', '=', userId)
      .where('id', '=', categoryId)
      .where('deletedAt', 'is', null)
      .forShare()
      .executeTakeFirst();
    if (category === undefined) {
      throw UNKNOWN_CATEGORY;
    }
  }

  // Locked FOR SHARE so the parent can't be deleted, or made a sub-task itself, until this commits.
  private async lockParent(
    trx: Transaction<Database>,
    userId: string,
    taskId: string | null,
    parentTaskId: string,
  ): Promise<TaskRow> {
    if (parentTaskId === taskId) {
      throw NESTED_PARENT;
    }
    const parent = await trx
      .selectFrom('tasks')
      .selectAll()
      .where('userId', '=', userId)
      .where('id', '=', parentTaskId)
      .where('deletedAt', 'is', null)
      .forShare()
      .executeTakeFirst();
    if (parent === undefined) {
      throw UNKNOWN_PARENT;
    }
    if (parent.parentTaskId !== null) {
      throw NESTED_PARENT;
    }
    return parent;
  }

  private async hasSubTasks(executor: Executor, userId: string, taskId: string): Promise<boolean> {
    const child = await executor
      .selectFrom('tasks')
      .select('id')
      .where('userId', '=', userId)
      .where('parentTaskId', '=', taskId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    return child !== undefined;
  }

  /**
   * Writes the same change to each of a task's live sub-tasks, with a fresh stamp on each field,
   * so devices take the server's value. `openOnly` leaves completed sub-tasks alone.
   */
  private async updateSubTasks(
    trx: Transaction<Database>,
    userId: string,
    parentTaskId: string,
    changes: Updateable<TasksTable>,
    fields: Array<ClockedField>,
    openOnly = false,
  ): Promise<void> {
    let query = trx
      .selectFrom('tasks')
      .select(['id', 'fieldClocks'])
      .where('userId', '=', userId)
      .where('parentTaskId', '=', parentTaskId)
      .where('deletedAt', 'is', null);
    if (openOnly) {
      query = query.where('completedAt', 'is', null);
    }
    for (const child of await query.forUpdate().execute()) {
      const stamp = this.hlc.tick(Object.values(child.fieldClocks));
      const fieldClocks: FieldClocks = { ...child.fieldClocks };
      for (const field of fields) {
        fieldClocks[field] = stamp;
      }
      await trx
        .updateTable('tasks')
        .set({ ...changes, fieldClocks })
        .where('userId', '=', userId)
        .where('id', '=', child.id)
        .execute();
    }
  }

  private async endOfSiblings(
    executor: Executor,
    userId: string,
    parentTaskId: string,
  ): Promise<string> {
    const last = await executor
      .selectFrom('tasks')
      .select((eb) => eb.fn.max<string | null>(sql<string>`position COLLATE "C"`).as('position'))
      .where('userId', '=', userId)
      .where('parentTaskId', '=', parentTaskId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    return generateKeyBetween(last?.position ?? null, null);
  }

  private async endOfGroup(
    executor: Executor,
    userId: string,
    categoryId: string,
    priority: number,
  ): Promise<string> {
    const last = await executor
      .selectFrom('tasks')
      // Fractional-index keys compare byte by byte. A locale collation would misplace them.
      .select((eb) => eb.fn.max<string | null>(sql<string>`position COLLATE "C"`).as('position'))
      .where('userId', '=', userId)
      .where('categoryId', '=', categoryId)
      .where('priority', '=', priority)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
    return generateKeyBetween(last?.position ?? null, null);
  }

  // Postgres decides what "today" is in SQL, so the zone must be one it knows. The list is read
  // once; it only changes when Postgres is upgraded.
  private async assertTimeZone(tz: string): Promise<void> {
    this.timeZones ??= sql<{ name: string }>`SELECT name FROM pg_timezone_names`
      .execute(this.db)
      .then((result) => new Set(result.rows.map((row) => row.name)));
    if (!(await this.timeZones).has(tz)) {
      throw badRequest('tz is not a time zone this server recognises.');
    }
  }
}

/** A new task's fields, from structured input or from parsing raw input. */
type TaskDraft = {
  title: string;
  notes: string | null;
  categoryId: string;
  parentTaskId: string | null;
  priority: number;
  position: string | null;
  doDate: TaskDate | null;
  deadline: TaskDate | null;
  rawInput: string | null;
  inputAt: string | null;
  inputTz: string | null;
  clocked: Array<ClockedField>;
};
