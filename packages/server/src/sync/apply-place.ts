import type { Updateable } from 'kysely';
import { badRequest } from '../api/problem.js';
import type { PlacesTable } from '../db/schema.js';
import { idTaken, toDate } from './context.js';
import type { PushContext, Schemas } from './context.js';
import { merge } from './merge.js';
import type { PlaceRow } from './rows.js';

type Operation = Schemas['PlaceOperation'];

const tombstoneAlarms = async (ctx: PushContext, placeId: string, at: Date): Promise<void> => {
  const alarms = await ctx.trx
    .updateTable('alarms')
    .set({ deletedAt: at })
    .where('userId', '=', ctx.userId)
    .where('placeId', '=', placeId)
    .where('deletedAt', 'is', null)
    .returning('id')
    .execute();
  for (const alarm of alarms) {
    ctx.touched.alarms.add(alarm.id);
  }
};

const create = async (ctx: PushContext, op: Operation): Promise<void> => {
  const { name, address = null, latitude, longitude, radiusM, deletedAt = null } = op.fields;
  if (
    name === undefined ||
    latitude === undefined ||
    longitude === undefined ||
    radiusM === undefined
  ) {
    throw badRequest('A new place needs a name, latitude, longitude and radiusM.');
  }
  await ctx.trx
    .insertInto('places')
    .values({
      id: op.id,
      userId: ctx.userId,
      name,
      address,
      latitude,
      longitude,
      radiusM,
      deletedAt: toDate(deletedAt),
      fieldClocks: merge(op.fields, op.clocks, {}).clocks,
    })
    .execute();
};

const update = async (ctx: PushContext, op: Operation, current: PlaceRow): Promise<void> => {
  const { fields } = op;
  const { accepted, clocks } = merge(fields, op.clocks, current.fieldClocks);
  if (accepted.size === 0) {
    return;
  }
  const changes: Updateable<PlacesTable> = {};
  if (accepted.has('name') && fields.name !== undefined) {
    changes.name = fields.name;
  }
  if (accepted.has('address') && fields.address !== undefined) {
    changes.address = fields.address;
  }
  if (accepted.has('latitude') && fields.latitude !== undefined) {
    changes.latitude = fields.latitude;
  }
  if (accepted.has('longitude') && fields.longitude !== undefined) {
    changes.longitude = fields.longitude;
  }
  if (accepted.has('radiusM') && fields.radiusM !== undefined) {
    changes.radiusM = fields.radiusM;
  }
  if (accepted.has('deletedAt') && fields.deletedAt !== undefined && fields.deletedAt !== null) {
    changes.deletedAt = new Date(fields.deletedAt);
    await tombstoneAlarms(ctx, current.id, changes.deletedAt);
  }
  await ctx.trx
    .updateTable('places')
    .set({ ...changes, fieldClocks: clocks })
    .where('id', '=', current.id)
    .execute();
};

export const applyPlace = async (ctx: PushContext, op: Operation): Promise<void> => {
  ctx.touched.places.add(op.id);
  const current = await ctx.trx
    .selectFrom('places')
    .selectAll()
    .where('id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  if (current === undefined) {
    return create(ctx, op);
  }
  if (current.userId !== ctx.userId) {
    throw idTaken('place');
  }
  // Delete wins: once a row is a tombstone, later writes to it are dropped.
  if (current.deletedAt !== null) {
    return;
  }
  return update(ctx, op, current);
};
