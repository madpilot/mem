import type { Kysely } from 'kysely';
import { ApiError, badRequest } from '../api/problem.js';
import type { Database } from '../db/schema.js';
import type { components } from '../api/generated/schema.js';
import {
  alarmChange,
  categoryChange,
  focusProfileChange,
  placeChange,
  taskChange,
} from './rows.js';

type Change = components['schemas']['Change'];

/** One row of the change feed, with the sequence number it's ordered by. */
type Sequenced = {
  seq: bigint;
  change: Change;
};

export type PullRequest = {
  userId: string;
  since: string | undefined;
  limit: number;
};

const CURSOR = /^\d{1,19}$/;

const parseCursor = (since: string | undefined): bigint => {
  if (since === undefined) {
    return 0n;
  }
  if (!CURSOR.test(since)) {
    throw badRequest('since is not a cursor this server issued.');
  }
  return BigInt(since);
};

const bySeq = (a: Sequenced, b: Sequenced): number => {
  if (a.seq === b.seq) {
    return 0;
  }
  return a.seq < b.seq ? -1 : 1;
};

/**
 * Reads every synced row written after a cursor, tombstones included, in sequence order. All five
 * tables draw from one sequence, so their rows interleave into one order.
 */
export const pullChanges = async (db: Kysely<Database>, request: PullRequest) => {
  const since = parseCursor(request.since);
  // One more than asked for, to learn whether there's more. Each table can contribute at most
  // that many to the first page, so reading that many from each is enough.
  const take = request.limit + 1;
  const after = since.toString();

  const [categories, tasks, alarms, places, focusProfiles] = await Promise.all([
    db
      .selectFrom('categories')
      .selectAll()
      .where('userId', '=', request.userId)
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(take)
      .execute(),
    db
      .selectFrom('tasks')
      .selectAll()
      .where('userId', '=', request.userId)
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(take)
      .execute(),
    db
      .selectFrom('alarms')
      .selectAll()
      .where('userId', '=', request.userId)
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(take)
      .execute(),
    db
      .selectFrom('places')
      .selectAll()
      .where('userId', '=', request.userId)
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(take)
      .execute(),
    db
      .selectFrom('focusProfiles')
      .selectAll()
      .where('userId', '=', request.userId)
      .where('seq', '>', after)
      .orderBy('seq')
      .limit(take)
      .execute(),
  ]);

  // Checked after the rows are read. A purge that commits before this check is seen here, and one
  // that commits after it removed nothing the rows above didn't already include.
  if (since > 0n) {
    const horizon = await db
      .selectFrom('syncHorizons')
      .select('purgedSeq')
      .where('userId', '=', request.userId)
      .executeTakeFirst();
    if (horizon !== undefined && since < BigInt(horizon.purgedSeq)) {
      throw new ApiError(
        410,
        'Rows deleted after this cursor have been purged. Discard local data and pull from 0.',
      );
    }
  }

  const rows: Array<Sequenced> = [
    ...categories.map((row) => ({ seq: BigInt(row.seq), change: categoryChange(row) })),
    ...tasks.map((row) => ({ seq: BigInt(row.seq), change: taskChange(row) })),
    ...alarms.map((row) => ({ seq: BigInt(row.seq), change: alarmChange(row) })),
    ...places.map((row) => ({ seq: BigInt(row.seq), change: placeChange(row) })),
    ...focusProfiles.map((row) => ({ seq: BigInt(row.seq), change: focusProfileChange(row) })),
  ].sort(bySeq);

  const page = rows.slice(0, request.limit);
  const last = page.at(-1);
  return {
    changes: page.map((row) => row.change),
    cursor: (last?.seq ?? since).toString(),
    hasMore: rows.length > request.limit,
  };
};
