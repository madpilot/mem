import { parse } from '@mem/parser';
import { generateKeyBetween } from 'fractional-indexing';
import { sql } from 'kysely';
import type { Transaction, Updateable } from 'kysely';
import { archivedCategoryIds } from '../api/categories.js';
import { toDateColumns } from '../api/dates.js';
import { badRequest } from '../api/problem.js';
import { fromParsedDate } from '../api/tasks.js';
import type { Database, FieldClocks, TasksTable } from '../db/schema.js';
import { idTaken, toDate } from './context.js';
import type { PushContext, Schemas } from './context.js';
import { liveAncestor } from './category-delete.js';
import { stampFields } from './field-clocks.js';
import { merge } from './merge.js';
import type { TaskRow } from './rows.js';

type Operation = Schemas['TaskOperation'];
type Fields = Schemas['TaskFields'];

const DEFAULT_PRIORITY = 3;

const assertValidPosition = (position: string): void => {
  try {
    generateKeyBetween(position, null);
  } catch {
    throw badRequest('position is not a valid fractional index.');
  }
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

/** The category to use, and whether the server chose it instead of the one asked for. */
type CategoryChoice = {
  categoryId: string;
  overridden: boolean;
};

// A task written into a category another device has deleted goes where that category's tasks
// went: its nearest live ancestor, or the Inbox. Locked FOR SHARE so the category can't be
// deleted until this commits.
const chooseCategory = async (
  trx: Transaction<Database>,
  userId: string,
  categoryId: string,
): Promise<CategoryChoice> => {
  const category = await trx
    .selectFrom('categories')
    .select(['userId', 'deletedAt'])
    .where('id', '=', categoryId)
    .forShare()
    .executeTakeFirst();
  if (category?.userId !== userId) {
    throw badRequest('categoryId is not a category.');
  }
  if (category.deletedAt !== null) {
    const ancestor = await liveAncestor(trx, userId, categoryId);
    return { categoryId: ancestor ?? (await inboxId(trx, userId)), overridden: true };
  }
  return { categoryId, overridden: false };
};

/** The parent to use, or `undefined` to keep the current one, and whether the server chose it. */
type ParentChoice = {
  parentTaskId: string | null | undefined;
  overridden: boolean;
  /** The parent's category, which a sub-task always shares. */
  categoryId?: string;
};

// A parent deleted on another device leaves the task at the top level, so it stays visible. A
// write that would nest two levels deep keeps the task where it was: the other write already won.
// Neither refuses the batch, because a device can't undo a write it made offline.
const chooseParent = async (
  trx: Transaction<Database>,
  userId: string,
  taskId: string,
  parentTaskId: string | null,
): Promise<ParentChoice> => {
  if (parentTaskId === null) {
    return { parentTaskId: null, overridden: false };
  }
  const parent = await trx
    .selectFrom('tasks')
    .select(['userId', 'deletedAt', 'parentTaskId', 'categoryId'])
    .where('id', '=', parentTaskId)
    .forShare()
    .executeTakeFirst();
  if (parent?.userId !== userId) {
    throw badRequest('parentTaskId is not a task.');
  }
  if (parent.deletedAt !== null) {
    return { parentTaskId: null, overridden: true };
  }
  const child = await trx
    .selectFrom('tasks')
    .select('id')
    .where('userId', '=', userId)
    .where('parentTaskId', '=', taskId)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  if (parentTaskId === taskId || parent.parentTaskId !== null || child !== undefined) {
    return { parentTaskId: undefined, overridden: true };
  }
  return { parentTaskId, overridden: false, categoryId: parent.categoryId };
};

const parentCategory = async (
  trx: Transaction<Database>,
  parentTaskId: string,
): Promise<string | undefined> => {
  const parent = await trx
    .selectFrom('tasks')
    .select('categoryId')
    .where('id', '=', parentTaskId)
    .executeTakeFirst();
  return parent?.categoryId;
};

/**
 * Writes the same change to a task's live sub-tasks, stamped by the server so devices take it.
 * Deleting also tombstones their alarms.
 */
const updateSubTasks = async (
  ctx: PushContext,
  parentTaskId: string,
  changes: Updateable<TasksTable>,
  fields: Array<string>,
): Promise<void> => {
  const children = await ctx.trx
    .selectFrom('tasks')
    .select(['id', 'fieldClocks'])
    .where('userId', '=', ctx.userId)
    .where('parentTaskId', '=', parentTaskId)
    .where('deletedAt', 'is', null)
    .forUpdate()
    .execute();
  for (const child of children) {
    ctx.touched.tasks.add(child.id);
    await ctx.trx
      .updateTable('tasks')
      .set({ ...changes, fieldClocks: stampFields(ctx.hlc, fields, child.fieldClocks) })
      .where('id', '=', child.id)
      .execute();
    if (changes.deletedAt instanceof Date) {
      await tombstoneAlarms(ctx, child.id, changes.deletedAt);
    }
  }
};

const endOfSiblings = async (
  trx: Transaction<Database>,
  userId: string,
  parentTaskId: string,
): Promise<string> => {
  const last = await trx
    .selectFrom('tasks')
    .select(sql<string | null>`max(position COLLATE "C")`.as('position'))
    .where('userId', '=', userId)
    .where('parentTaskId', '=', parentTaskId)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  return generateKeyBetween(last?.position ?? null, null);
};

const endOfGroup = async (
  trx: Transaction<Database>,
  userId: string,
  categoryId: string,
  priority: number,
): Promise<string> => {
  const last = await trx
    .selectFrom('tasks')
    .select(sql<string | null>`max(position COLLATE "C")`.as('position'))
    .where('userId', '=', userId)
    .where('categoryId', '=', categoryId)
    .where('priority', '=', priority)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  return generateKeyBetween(last?.position ?? null, null);
};

/** The columns that hold the fields an operation sets directly. */
const plainChanges = (fields: Fields, accepted: ReadonlySet<string>): Updateable<TasksTable> => {
  const changes: Updateable<TasksTable> = {};
  if (accepted.has('title') && fields.title !== undefined) {
    changes.title = fields.title;
  }
  if (accepted.has('notes') && fields.notes !== undefined) {
    changes.notes = fields.notes;
  }
  if (accepted.has('priority') && fields.priority !== undefined) {
    changes.priority = fields.priority;
  }
  if (accepted.has('position') && fields.position !== undefined) {
    assertValidPosition(fields.position);
    changes.position = fields.position;
  }
  if (accepted.has('doDate') && fields.doDate !== undefined) {
    const doDate = toDateColumns(fields.doDate);
    Object.assign(changes, { doDate: doDate.date, doTime: doDate.time, doInstant: doDate.instant });
  }
  if (accepted.has('deadline') && fields.deadline !== undefined) {
    const deadline = toDateColumns(fields.deadline);
    Object.assign(changes, {
      deadlineDate: deadline.date,
      deadlineTime: deadline.time,
      deadlineInstant: deadline.instant,
    });
  }
  // Completion is its own field, so edits to other fields never reopen a task.
  if (accepted.has('completedAt') && fields.completedAt !== undefined) {
    changes.completedAt = toDate(fields.completedAt);
  }
  if (accepted.has('rawInput') && fields.rawInput !== undefined) {
    changes.rawInput = fields.rawInput;
  }
  if (accepted.has('inputAt') && fields.inputAt !== undefined) {
    changes.inputAt = new Date(fields.inputAt);
  }
  if (accepted.has('inputTz') && fields.inputTz !== undefined) {
    changes.inputTz = fields.inputTz;
  }
  if (accepted.has('needsParse') && fields.needsParse !== undefined) {
    changes.needsParse = fields.needsParse;
  }
  return changes;
};

/** The raw input a task is waiting to have parsed, once an operation's changes are applied. */
type PendingParse = {
  rawInput: string;
  inputAt: Date;
  inputTz: string;
};

/**
 * Parses text captured where the parser can't run, such as on the Watch, as of when and where it
 * was entered. The parsed fields get server stamps, so they replace what the device stored. A
 * category, do date or deadline the text doesn't name is left as the device set it: adding from
 * Today on the Watch sends today's do date, which bare "Call Sam" mustn't clear.
 */
const parseDeferred = async (
  ctx: PushContext,
  pending: PendingParse,
): Promise<{ changes: Updateable<TasksTable>; fields: Array<string> }> => {
  const categories = await ctx.trx
    .selectFrom('categories')
    .select(['id', 'name', 'parentId', 'archivedAt'])
    .where('userId', '=', ctx.userId)
    .where('deletedAt', 'is', null)
    .execute();
  const archived = archivedCategoryIds(categories);
  let parsed;
  try {
    parsed = parse({
      text: pending.rawInput,
      now: pending.inputAt,
      tz: pending.inputTz,
      categories: categories.filter((row) => !archived.has(row.id)),
    });
  } catch (error) {
    // A time zone this server doesn't know. Leaving the flag set would retry it on every push,
    // so the raw text stays as the title.
    if (error instanceof RangeError) {
      return { changes: { needsParse: false }, fields: ['needsParse'] };
    }
    throw error;
  }
  const title = parsed.title.trim();
  const doDate = toDateColumns(fromParsedDate(parsed.doDate));
  const deadline = toDateColumns(fromParsedDate(parsed.deadline));
  const changes: Updateable<TasksTable> = {
    title: title === '' ? pending.rawInput : title,
    priority: parsed.priority,
    needsParse: false,
  };
  const fields = ['title', 'priority', 'needsParse'];
  if (parsed.doDate !== null) {
    changes.doDate = doDate.date;
    changes.doTime = doDate.time;
    changes.doInstant = doDate.instant;
    fields.push('doDate');
  }
  if (parsed.deadline !== null) {
    changes.deadlineDate = deadline.date;
    changes.deadlineTime = deadline.time;
    changes.deadlineInstant = deadline.instant;
    fields.push('deadline');
  }
  if (parsed.categoryId !== null) {
    changes.categoryId = parsed.categoryId;
    fields.push('categoryId');
  }
  return { changes, fields };
};

const pendingParse = (row: {
  needsParse: boolean;
  rawInput: string | null;
  inputAt: Date | null;
  inputTz: string | null;
}): PendingParse | undefined => {
  if (!row.needsParse) {
    return undefined;
  }
  if (row.rawInput === null || row.inputAt === null || row.inputTz === null) {
    throw badRequest('A task that needs parsing also needs rawInput, inputAt and inputTz.');
  }
  return { rawInput: row.rawInput, inputAt: row.inputAt, inputTz: row.inputTz };
};

const tombstoneAlarms = async (ctx: PushContext, taskId: string, at: Date): Promise<void> => {
  const alarms = await ctx.trx
    .updateTable('alarms')
    .set({ deletedAt: at })
    .where('userId', '=', ctx.userId)
    .where('taskId', '=', taskId)
    .where('deletedAt', 'is', null)
    .returning('id')
    .execute();
  for (const alarm of alarms) {
    ctx.touched.alarms.add(alarm.id);
  }
};

const create = async (ctx: PushContext, op: Operation): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  const title = fields.title ?? (fields.needsParse === true ? fields.rawInput : undefined);
  if (title === undefined) {
    throw badRequest('A new task needs a title, or raw input to parse.');
  }
  const restamped: Array<string> = [];
  const choice =
    fields.categoryId === undefined
      ? { categoryId: await inboxId(trx, userId), overridden: true }
      : await chooseCategory(trx, userId, fields.categoryId);
  if (choice.overridden) {
    restamped.push('categoryId');
  }
  const parent = await chooseParent(trx, userId, op.id, fields.parentTaskId ?? null);
  const parentTaskId = parent.parentTaskId ?? null;
  if (parent.overridden || fields.parentTaskId === undefined) {
    restamped.push('parentTaskId');
  }
  const priority = fields.priority ?? DEFAULT_PRIORITY;
  if (fields.priority === undefined) {
    restamped.push('priority');
  }
  if (fields.position === undefined) {
    restamped.push('position');
  }
  if (fields.title === undefined) {
    restamped.push('title');
  }
  const changes = plainChanges(fields, new Set(Object.keys(fields)));
  const needsParse = fields.needsParse ?? false;
  const pending = pendingParse({
    needsParse,
    rawInput: fields.rawInput ?? null,
    inputAt: toDate(fields.inputAt ?? null),
    inputTz: fields.inputTz ?? null,
  });
  const deletedAt = toDate(fields.deletedAt ?? null);
  const parsed =
    pending === undefined || deletedAt !== null
      ? { changes: {}, fields: [] }
      : await parseDeferred(ctx, pending);
  restamped.push(...parsed.fields);

  const values = { ...changes, ...parsed.changes };
  // A sub-task lives in its parent's category, whatever was sent or parsed.
  const categoryId = parent.categoryId ?? values.categoryId ?? choice.categoryId;
  if (parent.categoryId !== undefined && parent.categoryId !== fields.categoryId) {
    restamped.push('categoryId');
  }
  let clocks: FieldClocks = merge(fields, op.clocks, {}).clocks;
  if (restamped.length > 0) {
    clocks = stampFields(ctx.hlc, restamped, clocks);
  }
  const finalPriority = values.priority ?? priority;
  await trx
    .insertInto('tasks')
    .values({
      ...values,
      id: op.id,
      userId,
      title: values.title ?? title,
      categoryId,
      parentTaskId,
      priority: finalPriority,
      position:
        fields.position ??
        (parentTaskId === null
          ? await endOfGroup(trx, userId, categoryId, finalPriority)
          : await endOfSiblings(trx, userId, parentTaskId)),
      needsParse: values.needsParse ?? needsParse,
      deletedAt,
      fieldClocks: clocks,
    })
    .execute();
};

const update = async (ctx: PushContext, op: Operation, current: TaskRow): Promise<void> => {
  const { trx, userId } = ctx;
  const { fields } = op;
  const { accepted, clocks } = merge(fields, op.clocks, current.fieldClocks);
  if (accepted.size === 0) {
    return;
  }
  const changes = plainChanges(fields, accepted);
  const restamped: Array<string> = [];
  if (accepted.has('categoryId') && fields.categoryId !== undefined) {
    const choice = await chooseCategory(trx, userId, fields.categoryId);
    changes.categoryId = choice.categoryId;
    if (choice.overridden) {
      restamped.push('categoryId');
    }
  }
  if (accepted.has('parentTaskId') && fields.parentTaskId !== undefined) {
    const parent = await chooseParent(trx, userId, current.id, fields.parentTaskId);
    if (parent.parentTaskId !== undefined) {
      changes.parentTaskId = parent.parentTaskId;
    }
    if (parent.categoryId !== undefined) {
      changes.categoryId = parent.categoryId;
      restamped.push('categoryId');
    }
    if (parent.overridden) {
      restamped.push('parentTaskId');
    }
  }
  const parentTaskId =
    changes.parentTaskId === undefined ? current.parentTaskId : changes.parentTaskId;
  // A sub-task moved on its own goes back to its parent's category.
  if (parentTaskId !== null && changes.categoryId !== undefined && !accepted.has('parentTaskId')) {
    const categoryId = await parentCategory(trx, parentTaskId);
    if (categoryId !== undefined && categoryId !== changes.categoryId) {
      changes.categoryId = categoryId;
      restamped.push('categoryId');
    }
  }
  if (accepted.has('deletedAt') && fields.deletedAt !== undefined && fields.deletedAt !== null) {
    changes.deletedAt = new Date(fields.deletedAt);
    await tombstoneAlarms(ctx, current.id, changes.deletedAt);
    await updateSubTasks(ctx, current.id, { deletedAt: changes.deletedAt }, ['deletedAt']);
  }

  const pending =
    changes.deletedAt === undefined
      ? pendingParse({
          needsParse: changes.needsParse ?? current.needsParse,
          rawInput: changes.rawInput ?? current.rawInput,
          inputAt: changes.inputAt === undefined ? current.inputAt : toDate(fields.inputAt ?? null),
          inputTz: changes.inputTz ?? current.inputTz,
        })
      : undefined;
  if (pending !== undefined) {
    const parsed = await parseDeferred(ctx, pending);
    Object.assign(changes, parsed.changes);
    restamped.push(...parsed.fields);
  }

  await trx
    .updateTable('tasks')
    .set({
      ...changes,
      fieldClocks: restamped.length === 0 ? clocks : stampFields(ctx.hlc, restamped, clocks),
    })
    .where('id', '=', current.id)
    .execute();
  // A parent's sub-tasks move with it.
  if (
    changes.deletedAt === undefined &&
    changes.categoryId !== undefined &&
    changes.categoryId !== current.categoryId
  ) {
    await updateSubTasks(ctx, current.id, { categoryId: changes.categoryId }, ['categoryId']);
  }
};

export const applyTask = async (ctx: PushContext, op: Operation): Promise<void> => {
  ctx.touched.tasks.add(op.id);
  const current = await ctx.trx
    .selectFrom('tasks')
    .selectAll()
    .where('id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  if (current === undefined) {
    return create(ctx, op);
  }
  if (current.userId !== ctx.userId) {
    throw idTaken('task');
  }
  // Delete wins: once a row is a tombstone, later writes to it are dropped.
  if (current.deletedAt !== null) {
    return;
  }
  return update(ctx, op, current);
};
