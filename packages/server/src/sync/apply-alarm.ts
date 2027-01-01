import type { Updateable } from 'kysely';
import { toAlarm } from '../api/alarm-view.js';
import type { AlarmRow } from '../api/alarm-view.js';
import { toDateColumns } from '../api/dates.js';
import { badRequest } from '../api/problem.js';
import { AlarmAnchor, AlarmKind, LocationTrigger } from '../db/schema.js';
import type { AlarmsTable } from '../db/schema.js';
import { idTaken, toDate } from './context.js';
import type { PushContext, Schemas } from './context.js';
import { merge } from './merge.js';

type Operation = Schemas['AlarmOperation'];
type Fields = Schemas['AlarmFields'];
type AlarmTime = Schemas['AlarmTime'];

const TRIGGER_FIELDS = ['taskId', 'kind', 'at', 'anchor', 'offsetMinutes', 'placeId', 'trigger'];

const KIND_FIELDS: Record<string, Array<string>> = {
  absolute: ['at'],
  relative: ['anchor', 'offsetMinutes'],
  location: ['placeId', 'trigger'],
};

const toAnchor = (anchor: Schemas['AlarmAnchor']): AlarmAnchor => {
  switch (anchor) {
    case 'do':
      return AlarmAnchor.Do;
    case 'deadline':
      return AlarmAnchor.Deadline;
  }
};

const toLocationTrigger = (trigger: Schemas['LocationTrigger']): LocationTrigger => {
  switch (trigger) {
    case 'arrive':
      return LocationTrigger.Arrive;
    case 'leave':
      return LocationTrigger.Leave;
  }
};

// Compared by meaning, not text, so a retried create with an instant written another way still
// counts as the same alarm.
const sameTime = (a: AlarmTime, b: AlarmTime): boolean => {
  if (a.kind === 'instant' && b.kind === 'instant') {
    return new Date(a.instant).getTime() === new Date(b.instant).getTime();
  }
  if (a.kind === 'floatingDateTime' && b.kind === 'floatingDateTime') {
    return a.date === b.date && a.time === b.time;
  }
  return false;
};

// What sets an alarm off can't change once it exists. A retried create sends the same trigger,
// which is fine; a different one is a client bug.
const assertSameTrigger = (fields: Fields, current: AlarmRow): void => {
  const shown = toAlarm(current);
  const differs =
    (fields.taskId !== undefined && fields.taskId !== shown.taskId) ||
    (fields.kind !== undefined && fields.kind !== shown.kind) ||
    (fields.at !== undefined && (shown.kind !== 'absolute' || !sameTime(fields.at, shown.at))) ||
    (fields.anchor !== undefined &&
      (shown.kind !== 'relative' || fields.anchor !== shown.anchor)) ||
    (fields.offsetMinutes !== undefined &&
      (shown.kind !== 'relative' || fields.offsetMinutes !== shown.offsetMinutes)) ||
    (fields.placeId !== undefined &&
      (shown.kind !== 'location' || fields.placeId !== shown.placeId)) ||
    (fields.trigger !== undefined &&
      (shown.kind !== 'location' || fields.trigger !== shown.trigger));
  if (differs) {
    throw badRequest("An alarm's trigger can't change. Delete it and add a new one.");
  }
};

/** Whether the row a new alarm hangs off is gone, in which case the alarm starts deleted too. */
const parentDeleted = async (
  ctx: PushContext,
  table: 'tasks' | 'places',
  id: string,
): Promise<boolean> => {
  const row = await ctx.trx
    .selectFrom(table)
    .select(['userId', 'deletedAt'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (row?.userId !== ctx.userId) {
    throw badRequest(`${table === 'tasks' ? 'taskId' : 'placeId'} is not a ${table.slice(0, -1)}.`);
  }
  return row.deletedAt !== null;
};

const triggerColumns = (fields: Fields) => {
  if (fields.kind === 'absolute' && fields.at !== undefined) {
    const at = toDateColumns(fields.at);
    return {
      kind: AlarmKind.Absolute,
      atDate: at.date,
      atTime: at.time,
      atInstant: at.instant,
    };
  }
  if (
    fields.kind === 'relative' &&
    fields.anchor !== undefined &&
    fields.offsetMinutes !== undefined
  ) {
    return {
      kind: AlarmKind.Relative,
      relativeAnchor: toAnchor(fields.anchor),
      relativeOffsetMinutes: fields.offsetMinutes,
    };
  }
  if (fields.kind === 'location' && fields.placeId !== undefined && fields.trigger !== undefined) {
    return {
      kind: AlarmKind.Location,
      placeId: fields.placeId,
      locationTrigger: toLocationTrigger(fields.trigger),
    };
  }
  throw badRequest("A new alarm's fields don't match its kind.");
};

const create = async (ctx: PushContext, op: Operation): Promise<void> => {
  const { fields } = op;
  if (fields.taskId === undefined || fields.kind === undefined) {
    throw badRequest('A new alarm needs a taskId and a kind.');
  }
  const allowed = new Set(KIND_FIELDS[fields.kind]);
  const foreign = TRIGGER_FIELDS.filter(
    (field) => field !== 'taskId' && field !== 'kind' && field in fields && !allowed.has(field),
  );
  if (foreign.length > 0) {
    throw badRequest(`A ${fields.kind} alarm can't have ${foreign.join(' or ')}.`);
  }
  const columns = triggerColumns(fields);

  // An alarm added offline to a task or place another device deleted is kept as a tombstone, so
  // the batch still applies and every device stops scheduling it.
  const orphaned =
    (await parentDeleted(ctx, 'tasks', fields.taskId)) ||
    (fields.placeId !== undefined && (await parentDeleted(ctx, 'places', fields.placeId)));
  const deletedAt = toDate(fields.deletedAt ?? null) ?? (orphaned ? ctx.now : null);

  await ctx.trx
    .insertInto('alarms')
    .values({
      ...columns,
      id: op.id,
      userId: ctx.userId,
      taskId: fields.taskId,
      isPriority: fields.isPriority ?? false,
      snoozedUntil: toDate(fields.snoozedUntil ?? null),
      deletedAt,
      fieldClocks: merge(fields, op.clocks, {}).clocks,
    })
    .execute();
};

const update = async (ctx: PushContext, op: Operation, current: AlarmRow): Promise<void> => {
  const { fields } = op;
  assertSameTrigger(fields, current);
  const { accepted, clocks } = merge(fields, op.clocks, current.fieldClocks);
  if (accepted.size === 0) {
    return;
  }
  const changes: Updateable<AlarmsTable> = {};
  if (accepted.has('isPriority') && fields.isPriority !== undefined) {
    changes.isPriority = fields.isPriority;
  }
  if (accepted.has('snoozedUntil') && fields.snoozedUntil !== undefined) {
    changes.snoozedUntil = toDate(fields.snoozedUntil);
  }
  if (accepted.has('deletedAt') && fields.deletedAt !== undefined && fields.deletedAt !== null) {
    changes.deletedAt = new Date(fields.deletedAt);
  }
  await ctx.trx
    .updateTable('alarms')
    .set({ ...changes, fieldClocks: clocks })
    .where('id', '=', current.id)
    .execute();
};

export const applyAlarm = async (ctx: PushContext, op: Operation): Promise<void> => {
  ctx.touched.alarms.add(op.id);
  const current = await ctx.trx
    .selectFrom('alarms')
    .selectAll()
    .where('id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  if (current === undefined) {
    return create(ctx, op);
  }
  if (current.userId !== ctx.userId) {
    throw idTaken('alarm');
  }
  // Delete wins: once a row is a tombstone, later writes to it are dropped.
  if (current.deletedAt !== null) {
    return;
  }
  return update(ctx, op, current);
};
