import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapOwner } from '../src/auth/owner.js';
import { generateTotpSecret } from '../src/auth/totp.js';
import { connectionConfig } from '../src/db/connect.js';
import { PostgresChangeListener } from '../src/sync/change-listener.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';

let database: TestDatabase;
let userId: string;

beforeAll(async () => {
  database = await startDatabase();
  ({ userId } = await bootstrapOwner(database.app, randomBytes(32), {
    displayName: 'Owner',
    password: 'correct horse battery staple',
    totpSecret: generateTotpSecret(),
  }));
});

afterAll(async () => {
  await database.stop();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

const renameInbox = async (name: string): Promise<bigint> => {
  const row = await database.app
    .updateTable('categories')
    .set({ name })
    .where('userId', '=', userId)
    .where('isInbox', '=', true)
    .returning('seq')
    .executeTakeFirstOrThrow();
  return BigInt(row.seq);
};

describe('PostgresChangeListener', () => {
  let listener: PostgresChangeListener;
  let heard: Array<bigint>;
  let unsubscribe: () => void;

  const instance = () => listener;

  beforeEach(async () => {
    heard = [];
    listener = new PostgresChangeListener(connectionConfig(database.appConfig), () => undefined);
    await instance().start();
    unsubscribe = instance().subscribe(userId, (seq) => heard.push(seq));
  });

  afterEach(async () => {
    await instance().stop();
  });

  /** Waits for the next seq a subscriber hears. */
  const nextSeq = async (): Promise<bigint> => {
    const before = heard.length;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const seq = heard[before];
      if (seq !== undefined) {
        return seq;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('No change was announced.');
  };

  describe('a committed write', () => {
    it('tells subscribers its seq', async () => {
      const heardSeq = nextSeq();
      const seq = await renameInbox('Inbox');

      expect(await heardSeq).toBe(seq);
    });
  });

  describe('a subscriber to every user', () => {
    it('hears the user and seq of each committed write', async () => {
      const everyone: Array<[string, bigint]> = [];
      const stop = instance().subscribeAll((user, seq) => everyone.push([user, seq]));
      const heardSeq = nextSeq();

      const seq = await renameInbox('Inbox');
      await heardSeq;
      stop();

      expect(everyone).toEqual([[userId, seq]]);
    });
  });

  describe('a transaction with several writes', () => {
    it('tells subscribers only the highest seq', async () => {
      const seq = await database.app.transaction().execute(async (trx) => {
        await trx
          .updateTable('categories')
          .set({ name: 'Inbox' })
          .where('userId', '=', userId)
          .execute();
        const last = await trx
          .updateTable('categories')
          .set({ name: 'Inbox' })
          .where('userId', '=', userId)
          .where('isInbox', '=', true)
          .returning('seq')
          .executeTakeFirstOrThrow();
        return BigInt(last.seq);
      });
      await settle();

      expect(heard).toEqual([seq]);
    });
  });

  describe('a rolled-back write', () => {
    it('tells subscribers nothing', async () => {
      await database.app
        .transaction()
        .execute(async (trx) => {
          await trx
            .updateTable('categories')
            .set({ name: 'Inbox' })
            .where('userId', '=', userId)
            .execute();
          throw new Error('roll back');
        })
        .catch(() => undefined);
      await settle();

      expect(heard).toEqual([]);
    });
  });

  describe('after unsubscribing', () => {
    it('tells the subscriber nothing', async () => {
      unsubscribe();
      await renameInbox('Inbox');
      await settle();

      expect(heard).toEqual([]);
    });
  });

  describe('when its connection is cut', () => {
    beforeEach(async () => {
      await sql`
        SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = 'LISTEN changes'
      `.execute(database.app);
      // The first retry comes after a second.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    });

    it('reconnects and hears later writes', async () => {
      const heardSeq = nextSeq();
      const seq = await renameInbox('Inbox');

      expect(await heardSeq).toBe(seq);
    });
  });
});
