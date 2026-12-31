import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A WebAuthn challenge lives here between the options request and the browser's answer. Each one
// is bound to an oidc-provider interaction, which only the browser holding its cookie can resume,
// and is deleted as it's checked so it can't be answered twice.
export const webauthnChallenges: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE TABLE webauthn_challenges (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        interaction_uid text NOT NULL,
        purpose text NOT NULL CHECK (purpose IN ('register', 'authenticate')),
        challenge text NOT NULL,
        user_id uuid REFERENCES users (id),
        expires_at timestamptz NOT NULL,
        UNIQUE (interaction_uid, purpose),
        CHECK (purpose = 'authenticate' OR user_id IS NOT NULL)
      )
    `.execute(db);
  },
};
