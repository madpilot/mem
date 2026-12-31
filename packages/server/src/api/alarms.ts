import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Insertable, Kysely, Transaction, Updateable } from 'kysely';
import pg from 'pg';
import type { Clock } from '../auth/interactions.js';
import { AlarmAnchor, AlarmKind, LocationTrigger } from '../db/schema.js';
import type { AlarmsTable, Database } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import { stampFields } from '../sync/field-clocks.js';
import type { HybridClock } from '../sync/hlc.js';
import { toAlarm } from './alarm-view.js';
import type { AlarmRow } from './alarm-view.js';
import type { Authenticator } from './authenticate.js';
import { toDateColumns } from './dates.js';
import type { components } from './generated/schema.js';
import { lockLivePlace } from './places.js';
import { badRequest, conflict, notFound } from './problem.js';
import { findTask } from './tasks.js';

type Schemas = components['schemas'];
type IdParams = { id: string };

/** The columns that say what sets an alarm off, and the API fields they hold. */
type Trigger = {
  columns: Omit<Insertable<AlarmsTable>, 'userId' | 'taskId' | 'fieldClocks'>;
  fields: Array<string>;
};

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  error instanceof pg.DatabaseError && error.code === '23505' && error.constraint === constraint;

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

/** Alarms on tasks. What triggers an alarm is fixed once it's created. */
export class AlarmService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
    private readonly clock: Clock,
  ) {}

  async createAlarm(
    request: FastifyRequest<{ Params: IdParams; Body: Schemas['AlarmCreate'] }>,
    reply: FastifyReply,
  ) {
    const { userId } = this.auth.principalOf(request);
    const body = request.body;

    const row = await this.db
      .transaction()
      .execute(async (trx) => {
        await lockUserWrites(trx, userId);
        // Locked so a task deleted at the same moment can't keep a live alarm: deleting a task
        // tombstones its alarms.
        const task = await findTask(trx, userId, request.params.id, true);
        const trigger = await this.trigger(trx, userId, body);
        return trx
          .insertInto('alarms')
          .values({
            ...(body.id === undefined ? {} : { id: body.id }),
            ...trigger.columns,
            userId,
            taskId: task.id,
            isPriority: body.isPriority ?? false,
            fieldClocks: stampFields(this.hlc, [...trigger.fields, 'isPriority']),
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'alarms_pkey')) {
          throw conflict('An alarm with that ID already exists.');
        }
        throw error;
      });
    return reply.code(201).send(toAlarm(row));
  }

  async updateAlarm(request: FastifyRequest<{ Params: IdParams; Body: Schemas['AlarmPatch'] }>) {
    const { userId } = this.auth.principalOf(request);
    const patch = request.body;

    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await this.liveAlarm(trx, userId, request.params.id);
      const changes: Updateable<AlarmsTable> = {};
      const changed: Array<string> = [];
      if (patch.isPriority !== undefined && patch.isPriority !== current.isPriority) {
        changes.isPriority = patch.isPriority;
        changed.push('isPriority');
      }
      // The schema only allows null here, so this clears a snooze.
      if (patch.snoozedUntil !== undefined && current.snoozedUntil !== null) {
        changes.snoozedUntil = null;
        changed.push('snoozedUntil');
      }
      return this.write(trx, userId, current, changes, changed);
    });
  }

  async snoozeAlarm(request: FastifyRequest<{ Params: IdParams; Body: Schemas['Snooze'] }>) {
    const { userId } = this.auth.principalOf(request);
    const until = new Date(request.body.until);

    return this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await this.liveAlarm(trx, userId, request.params.id);
      return this.write(trx, userId, current, { snoozedUntil: until }, ['snoozedUntil']);
    });
  }

  async deleteAlarm(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    await this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const current = await this.liveAlarm(trx, userId, request.params.id);
      await trx
        .updateTable('alarms')
        .set({ deletedAt: this.clock() })
        .where('userId', '=', userId)
        .where('id', '=', current.id)
        .execute();
    });
    return reply.code(204).send();
  }

  private async trigger(
    trx: Transaction<Database>,
    userId: string,
    body: Schemas['AlarmCreate'],
  ): Promise<Trigger> {
    switch (body.kind) {
      case 'absolute': {
        const at = toDateColumns(body.at);
        return {
          columns: {
            kind: AlarmKind.Absolute,
            atDate: at.date,
            atTime: at.time,
            atInstant: at.instant,
          },
          fields: ['at'],
        };
      }
      case 'relative':
        return {
          columns: {
            kind: AlarmKind.Relative,
            relativeAnchor: toAnchor(body.anchor),
            relativeOffsetMinutes: body.offsetMinutes,
          },
          fields: ['anchor', 'offsetMinutes'],
        };
      case 'location':
        // Locked so the place can't be deleted while this alarm is added: deleting a place
        // tombstones its alarms.
        await lockLivePlace(trx, userId, body.placeId, badRequest('placeId is not a place.'));
        return {
          columns: {
            kind: AlarmKind.Location,
            placeId: body.placeId,
            locationTrigger: toLocationTrigger(body.trigger),
          },
          fields: ['placeId', 'trigger'],
        };
    }
  }

  private async write(
    trx: Transaction<Database>,
    userId: string,
    current: AlarmRow,
    changes: Updateable<AlarmsTable>,
    changed: Array<string>,
  ) {
    if (changed.length === 0) {
      return toAlarm(current);
    }
    const row = await trx
      .updateTable('alarms')
      .set({ ...changes, fieldClocks: stampFields(this.hlc, changed, current.fieldClocks) })
      .where('userId', '=', userId)
      .where('id', '=', current.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    return toAlarm(row);
  }

  private async liveAlarm(
    trx: Transaction<Database>,
    userId: string,
    id: string,
  ): Promise<AlarmRow> {
    const row = await trx
      .selectFrom('alarms')
      .selectAll()
      .where('userId', '=', userId)
      .where('id', '=', id)
      .where('deletedAt', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) {
      throw notFound('alarm');
    }
    return row;
  }
}
