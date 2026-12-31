import { sql } from 'kysely';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';

/** How long a tombstone is kept, so offline devices can still learn of the delete. */
export const TOMBSTONE_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many rows a purge removed, by table. */
export type PurgeResult = {
  tombstones: number;
  oidcPayloads: number;
  webauthnChallenges: number;
  webSessions: number;
};

/** A purged row: its owner and seq. */
type Purged = {
  userId: string;
  seq: string;
};

const recordHorizons = async (trx: Transaction<Database>, purged: Array<Purged>): Promise<void> => {
  const highest = new Map<string, bigint>();
  for (const { userId, seq } of purged) {
    const value = BigInt(seq);
    const current = highest.get(userId);
    if (current === undefined || value > current) {
      highest.set(userId, value);
    }
  }
  for (const [userId, seq] of highest) {
    await trx
      .insertInto('syncHorizons')
      .values({ userId, purgedSeq: seq.toString() })
      .onConflict((conflict) =>
        conflict.column('userId').doUpdateSet({
          purgedSeq: sql<string>`GREATEST(sync_horizons.purged_seq, excluded.purged_seq)`,
        }),
      )
      .execute();
  }
};

// A row something still references is kept until that row goes too. Children are deleted first,
// so a whole deleted subtree is gone after a few runs.
const purgeTombstones = async (
  trx: Transaction<Database>,
  before: Date,
): Promise<Array<Purged>> => {
  const alarms = await trx
    .deleteFrom('alarms')
    .where('deletedAt', '<', before)
    .returning(['userId', 'seq'])
    .execute();
  const tasks = await trx
    .deleteFrom('tasks')
    .where('deletedAt', '<', before)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('alarms')
            .select('alarms.id')
            .whereRef('alarms.userId', '=', 'tasks.userId')
            .whereRef('alarms.taskId', '=', 'tasks.id'),
        ),
      ),
    )
    .returning(['userId', 'seq'])
    .execute();
  const places = await trx
    .deleteFrom('places')
    .where('deletedAt', '<', before)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('alarms')
            .select('alarms.id')
            .whereRef('alarms.userId', '=', 'places.userId')
            .whereRef('alarms.placeId', '=', 'places.id'),
        ),
      ),
    )
    .returning(['userId', 'seq'])
    .execute();
  const focusProfiles = await trx
    .deleteFrom('focusProfiles')
    .where('deletedAt', '<', before)
    .returning(['userId', 'seq'])
    .execute();
  const categories = await trx
    .deleteFrom('categories as parent')
    .where('parent.deletedAt', '<', before)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('tasks')
            .select('tasks.id')
            .whereRef('tasks.userId', '=', 'parent.userId')
            .whereRef('tasks.categoryId', '=', 'parent.id'),
        ),
      ),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('categories as child')
            .select('child.id')
            .whereRef('child.userId', '=', 'parent.userId')
            .whereRef('child.parentId', '=', 'parent.id'),
        ),
      ),
    )
    .returning(['parent.userId', 'parent.seq'])
    .execute();
  return [...alarms, ...tasks, ...places, ...focusProfiles, ...categories];
};

/**
 * Deletes tombstones past the retention period, and expired sign-in records. Each user's highest
 * purged seq is recorded in the same transaction, so a pull either still sees a tombstone or
 * learns that it must resync.
 */
export const purgeExpired = async (db: Kysely<Database>, now: Date): Promise<PurgeResult> => {
  const before = new Date(now.getTime() - TOMBSTONE_RETENTION_DAYS * DAY_MS);
  const tombstones = await db.transaction().execute(async (trx) => {
    const purged = await purgeTombstones(trx, before);
    await recordHorizons(trx, purged);
    return purged.length;
  });
  const oidcPayloads = await db
    .deleteFrom('oidcPayloads')
    .where('expiresAt', '<', now)
    .executeTakeFirst();
  const webauthnChallenges = await db
    .deleteFrom('webauthnChallenges')
    .where('expiresAt', '<', now)
    .executeTakeFirst();
  const webSessions = await db
    .deleteFrom('webSessions')
    .where('expiresAt', '<', now)
    .executeTakeFirst();
  return {
    tombstones,
    oidcPayloads: Number(oidcPayloads.numDeletedRows),
    webauthnChallenges: Number(webauthnChallenges.numDeletedRows),
    webSessions: Number(webSessions.numDeletedRows),
  };
};
