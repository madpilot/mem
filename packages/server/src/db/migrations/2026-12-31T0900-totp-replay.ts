import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Records the last TOTP time step used, so a code can't be replayed within its 30-second window.
export const totpReplay: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE totp_secrets ADD COLUMN last_used_step bigint`.execute(db);
  },
};
