import type { FastifyRequest } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import type { Authenticator } from '../api/authenticate.js';
import type { operations } from '../api/generated/schema.js';
import { ApiError } from '../api/problem.js';
import type { Clock } from '../auth/interactions.js';
import type { Database } from '../db/schema.js';
import { lockUserWrites } from '../db/user-lock.js';
import { applyAlarm } from './apply-alarm.js';
import { applyCategory } from './apply-category.js';
import { applyFocusProfile } from './apply-focus-profile.js';
import { applyPlace } from './apply-place.js';
import { applyTask } from './apply-task.js';
import { emptyTouched } from './context.js';
import type { PushContext, Schemas, Touched } from './context.js';
import type { HybridClock } from './hlc.js';
import { assertStamped } from './merge.js';
import { pullChanges } from './pull.js';
import {
  alarmChange,
  categoryChange,
  focusProfileChange,
  placeChange,
  taskChange,
} from './rows.js';

type PullQuery = NonNullable<operations['pullChanges']['parameters']['query']>;

const DEFAULT_LIMIT = 100;

// The REST endpoints need categories:write to change categories and focus profiles, so a push
// that does needs it too.
const CATEGORY_ENTITIES = new Set(['category', 'focusProfile']);

const bySeq = (a: Schemas['Change'], b: Schemas['Change']): number => {
  const left = BigInt(a.row.seq);
  const right = BigInt(b.row.seq);
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
};

// `id IN ()` isn't valid SQL, so a set with no IDs reads nothing.
const idsOrNone = (ids: Set<string>): Array<string> =>
  ids.size === 0 ? ['00000000-0000-0000-0000-000000000000'] : [...ids];

const readTouched = async (
  trx: Transaction<Database>,
  touched: Touched,
): Promise<Array<Schemas['Change']>> => {
  const [categories, tasks, alarms, places, focusProfiles] = await Promise.all([
    trx
      .selectFrom('categories')
      .selectAll()
      .where('id', 'in', idsOrNone(touched.categories))
      .execute(),
    trx.selectFrom('tasks').selectAll().where('id', 'in', idsOrNone(touched.tasks)).execute(),
    trx.selectFrom('alarms').selectAll().where('id', 'in', idsOrNone(touched.alarms)).execute(),
    trx.selectFrom('places').selectAll().where('id', 'in', idsOrNone(touched.places)).execute(),
    trx
      .selectFrom('focusProfiles')
      .selectAll()
      .where('id', 'in', idsOrNone(touched.focusProfiles))
      .execute(),
  ]);
  return [
    ...categories.map(categoryChange),
    ...tasks.map(taskChange),
    ...alarms.map(alarmChange),
    ...places.map(placeChange),
    ...focusProfiles.map(focusProfileChange),
  ].sort(bySeq);
};

/** The change feed and the push endpoint offline clients sync through. */
export class SyncService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly hlc: HybridClock,
    private readonly clock: Clock,
  ) {}

  async pullChanges(request: FastifyRequest<{ Querystring: PullQuery }>) {
    const { userId } = this.auth.principalOf(request);
    return pullChanges(this.db, {
      userId,
      since: request.query.since,
      limit: request.query.limit ?? DEFAULT_LIMIT,
    });
  }

  async pushChanges(request: FastifyRequest<{ Body: Schemas['OperationBatch'] }>) {
    const { userId, scopes } = this.auth.principalOf(request);
    const { operations } = request.body;
    if (
      !scopes.has('categories:write') &&
      operations.some((operation) => CATEGORY_ENTITIES.has(operation.entity))
    ) {
      throw new ApiError(403, 'Changing categories or focus profiles needs categories:write.', {
        'www-authenticate': 'Bearer error="insufficient_scope", scope="categories:write"',
      });
    }
    const now = this.clock();
    for (const operation of operations) {
      assertStamped(operation.fields, operation.clocks, now);
    }

    const changes = await this.db.transaction().execute(async (trx) => {
      await lockUserWrites(trx, userId);
      const ctx: PushContext = { trx, userId, hlc: this.hlc, now, touched: emptyTouched() };
      // In order, so an operation can use a row an earlier one in the batch created.
      for (const operation of operations) {
        switch (operation.entity) {
          case 'category':
            await applyCategory(ctx, operation);
            break;
          case 'task':
            await applyTask(ctx, operation);
            break;
          case 'alarm':
            await applyAlarm(ctx, operation);
            break;
          case 'place':
            await applyPlace(ctx, operation);
            break;
          case 'focusProfile':
            await applyFocusProfile(ctx, operation);
            break;
        }
      }
      return readTouched(trx, ctx.touched);
    });

    return { changes, cursor: changes.at(-1)?.row.seq ?? '0' };
  }
}
