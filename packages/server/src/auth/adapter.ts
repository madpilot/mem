import type { Kysely } from 'kysely';
import type { Adapter, AdapterConstructor, AdapterPayload } from 'oidc-provider';
import type { Database } from '../db/schema.js';

// Anyone can register a client, and oidc-provider stores registrations without an expiry. Until a
// client is granted access, it lapses after this long, so unused registrations can't pile up.
const UNGRANTED_CLIENT_TTL_SECONDS = 24 * 60 * 60;

/** Keeps a registered client for good, once someone has granted it access. */
export const keepClient = async (db: Kysely<Database>, clientId: string): Promise<void> => {
  await db
    .updateTable('oidcPayloads')
    .set({ expiresAt: null })
    .where('type', '=', 'Client')
    .where('id', '=', clientId)
    .execute();
};

type Row = {
  payload: AdapterPayload;
  expiresAt: Date | null;
  consumedAt: Date | null;
};

/**
 * Stores every oidc-provider model (clients, grants, codes, tokens, sessions) in `oidc_payloads`.
 * Each model is one `type`. Expired rows are treated as missing; a scheduled job deletes them.
 */
export const postgresAdapter = (db: Kysely<Database>): AdapterConstructor =>
  // oidc-provider constructs one adapter per model and names it after the model.
  class PostgresAdapter implements Adapter {
    constructor(private readonly type: string) {}

    async upsert(id: string, payload: AdapterPayload, expiresIn: number): Promise<void> {
      const ttl = this.type === 'Client' ? UNGRANTED_CLIENT_TTL_SECONDS : expiresIn;
      const expiresAt = ttl > 0 ? new Date(Date.now() + ttl * 1000) : null;
      const values = {
        payload: JSON.stringify(payload),
        grantId: payload.grantId ?? null,
        userCode: payload.userCode ?? null,
        uid: payload.uid ?? null,
        expiresAt,
      };

      await db
        .insertInto('oidcPayloads')
        .values({ id, type: this.type, consumedAt: null, ...values })
        .onConflict((conflict) => conflict.columns(['id', 'type']).doUpdateSet(values))
        .execute();
    }

    async find(id: string): Promise<AdapterPayload | undefined> {
      const row = await this.select().where('id', '=', id).executeTakeFirst();
      return live(row);
    }

    async findByUid(uid: string): Promise<AdapterPayload | undefined> {
      const row = await this.select().where('uid', '=', uid).executeTakeFirst();
      return live(row);
    }

    async findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
      const row = await this.select().where('userCode', '=', userCode).executeTakeFirst();
      return live(row);
    }

    async consume(id: string): Promise<void> {
      await db
        .updateTable('oidcPayloads')
        .set({ consumedAt: new Date() })
        .where('id', '=', id)
        .where('type', '=', this.type)
        .execute();
    }

    async destroy(id: string): Promise<void> {
      await db
        .deleteFrom('oidcPayloads')
        .where('id', '=', id)
        .where('type', '=', this.type)
        .execute();
    }

    // Revoking a grant removes every artifact issued under it, whatever its model.
    async revokeByGrantId(grantId: string): Promise<void> {
      await db.deleteFrom('oidcPayloads').where('grantId', '=', grantId).execute();
    }

    private select() {
      return db
        .selectFrom('oidcPayloads')
        .select(['payload', 'expiresAt', 'consumedAt'])
        .where('type', '=', this.type);
    }
  };

const live = (row: Row | undefined): AdapterPayload | undefined => {
  if (row === undefined) {
    return undefined;
  }
  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
    return undefined;
  }
  if (row.consumedAt === null) {
    return row.payload;
  }
  return { ...row.payload, consumed: Math.floor(row.consumedAt.getTime() / 1000) };
};
