import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

const SYNC_COLUMNS = `
  seq bigint NOT NULL DEFAULT nextval('change_seq'),
  field_clocks jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz`;

const SYNCED_TABLES = ['categories', 'tasks', 'places', 'alarms', 'focus_profiles'];

const dateShape = (prefix: string): string => `CHECK (
    (${prefix}_date IS NULL AND ${prefix}_time IS NULL AND ${prefix}_instant IS NULL)
    OR (${prefix}_date IS NOT NULL AND ${prefix}_instant IS NULL)
    OR (${prefix}_instant IS NOT NULL AND ${prefix}_date IS NULL AND ${prefix}_time IS NULL)
  )`;

const statements: Array<string> = [
  `CREATE SEQUENCE change_seq`,

  // Sets seq on every write, so a client can never choose its own position in the change feed.
  `CREATE FUNCTION touch_synced_row() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = mem, pg_temp
    AS $$
    BEGIN
      NEW.seq := nextval('change_seq');
      NEW.updated_at := now();
      RETURN NEW;
    END
    $$`,

  `CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    display_name text NOT NULL,
    password_hash text,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,

  // Composite (user_id, id) keys let child rows reference a parent that belongs to the same user.
  `CREATE TABLE categories (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    parent_id uuid,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    position text NOT NULL,
    is_inbox boolean NOT NULL DEFAULT false,
    ${SYNC_COLUMNS},
    UNIQUE (user_id, id),
    FOREIGN KEY (user_id, parent_id) REFERENCES categories (user_id, id),
    CONSTRAINT inbox_is_top_level CHECK (NOT is_inbox OR parent_id IS NULL),
    CONSTRAINT inbox_is_never_deleted CHECK (NOT is_inbox OR deleted_at IS NULL),
    CONSTRAINT not_own_parent CHECK (parent_id IS DISTINCT FROM id)
  )`,
  `CREATE UNIQUE INDEX categories_live_name ON categories (user_id, lower(name))
    WHERE deleted_at IS NULL`,
  `CREATE UNIQUE INDEX categories_one_inbox ON categories (user_id) WHERE is_inbox`,

  `CREATE TABLE tasks (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    category_id uuid NOT NULL,
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 1000),
    notes text CHECK (length(notes) <= 10000),
    priority smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 4),
    position text NOT NULL,
    do_date date,
    do_time time,
    do_instant timestamptz,
    deadline_date date,
    deadline_time time,
    deadline_instant timestamptz,
    completed_at timestamptz,
    recurrence_rule text,
    recurrence_basis text CHECK (recurrence_basis IN ('schedule', 'completion')),
    raw_input text CHECK (length(raw_input) BETWEEN 1 AND 1000),
    input_at timestamptz,
    input_tz text,
    needs_parse boolean NOT NULL DEFAULT false,
    ${SYNC_COLUMNS},
    UNIQUE (user_id, id),
    FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id),
    CONSTRAINT do_date_shape ${dateShape('do')},
    CONSTRAINT deadline_shape ${dateShape('deadline')},
    CONSTRAINT recurrence_is_complete CHECK ((recurrence_rule IS NULL) = (recurrence_basis IS NULL)),
    CONSTRAINT parse_input_is_complete CHECK (
      NOT needs_parse OR (raw_input IS NOT NULL AND input_at IS NOT NULL AND input_tz IS NOT NULL)
    )
  )`,
  `CREATE INDEX tasks_order ON tasks (user_id, category_id, priority, position)
    WHERE completed_at IS NULL AND deleted_at IS NULL`,
  `CREATE INDEX tasks_open_do_date ON tasks (user_id, do_date)
    WHERE completed_at IS NULL AND deleted_at IS NULL`,
  `CREATE INDEX tasks_open_do_instant ON tasks (user_id, do_instant)
    WHERE completed_at IS NULL AND deleted_at IS NULL`,
  `CREATE INDEX tasks_open_deadline_date ON tasks (user_id, deadline_date)
    WHERE completed_at IS NULL AND deleted_at IS NULL`,
  `CREATE INDEX tasks_open_deadline_instant ON tasks (user_id, deadline_instant)
    WHERE completed_at IS NULL AND deleted_at IS NULL`,

  `CREATE TABLE places (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    address text CHECK (length(address) <= 500),
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    radius_m integer NOT NULL CHECK (radius_m BETWEEN 50 AND 5000),
    ${SYNC_COLUMNS},
    UNIQUE (user_id, id)
  )`,

  `CREATE TABLE alarms (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    task_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('absolute', 'relative', 'location')),
    at_date date,
    at_time time,
    at_instant timestamptz,
    relative_anchor text CHECK (relative_anchor IN ('do', 'deadline')),
    relative_offset_minutes integer CHECK (relative_offset_minutes BETWEEN -43200 AND 43200),
    place_id uuid,
    location_trigger text CHECK (location_trigger IN ('arrive', 'leave')),
    is_priority boolean NOT NULL DEFAULT false,
    snoozed_until timestamptz,
    ${SYNC_COLUMNS},
    FOREIGN KEY (user_id, task_id) REFERENCES tasks (user_id, id),
    FOREIGN KEY (user_id, place_id) REFERENCES places (user_id, id),
    CONSTRAINT columns_match_kind CHECK (
      (
        kind = 'absolute'
        AND (
          (at_date IS NOT NULL AND at_time IS NOT NULL AND at_instant IS NULL)
          OR (at_instant IS NOT NULL AND at_date IS NULL AND at_time IS NULL)
        )
        AND relative_anchor IS NULL AND relative_offset_minutes IS NULL
        AND place_id IS NULL AND location_trigger IS NULL
      )
      OR (
        kind = 'relative'
        AND relative_anchor IS NOT NULL AND relative_offset_minutes IS NOT NULL
        AND at_date IS NULL AND at_time IS NULL AND at_instant IS NULL
        AND place_id IS NULL AND location_trigger IS NULL
      )
      OR (
        kind = 'location'
        AND place_id IS NOT NULL AND location_trigger IS NOT NULL
        AND at_date IS NULL AND at_time IS NULL AND at_instant IS NULL
        AND relative_anchor IS NULL AND relative_offset_minutes IS NULL
      )
    )
  )`,
  `CREATE INDEX alarms_task ON alarms (user_id, task_id)`,

  `CREATE TABLE focus_profiles (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    hidden_category_ids uuid[] NOT NULL DEFAULT '{}'
      CHECK (cardinality(hidden_category_ids) <= 500),
    notify_on_activate boolean NOT NULL DEFAULT false,
    ${SYNC_COLUMNS}
  )`,
  `CREATE UNIQUE INDEX focus_profiles_live_name ON focus_profiles (user_id, lower(name))
    WHERE deleted_at IS NULL`,

  ...SYNCED_TABLES.flatMap((table) => [
    `CREATE INDEX ${table}_seq ON ${table} (user_id, seq)`,
    `CREATE TRIGGER ${table}_touch BEFORE INSERT OR UPDATE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION touch_synced_row()`,
  ]),

  `CREATE TABLE passkeys (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    credential_id bytea NOT NULL UNIQUE,
    public_key bytea NOT NULL,
    sign_count bigint NOT NULL DEFAULT 0,
    transports text[] NOT NULL DEFAULT '{}',
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
  )`,

  `CREATE TABLE totp_secrets (
    user_id uuid PRIMARY KEY REFERENCES users (id),
    secret_encrypted bytea NOT NULL,
    confirmed_at timestamptz
  )`,

  `CREATE TABLE recovery_codes (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    code_hash text NOT NULL,
    used_at timestamptz
  )`,

  `CREATE TABLE web_sessions (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    session_hash text NOT NULL UNIQUE,
    tokens_encrypted bytea NOT NULL,
    user_agent text,
    ip inet,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  )`,

  `CREATE TABLE push_devices (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid NOT NULL REFERENCES users (id),
    grant_id text NOT NULL,
    platform text NOT NULL CHECK (platform IN ('ios', 'watchos')),
    apns_token text NOT NULL UNIQUE,
    apns_environment text NOT NULL CHECK (apns_environment IN ('sandbox', 'production')),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX push_devices_grant ON push_devices (grant_id)`,

  `CREATE TABLE audit_events (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id uuid REFERENCES users (id),
    type text NOT NULL,
    client_id text,
    ip inet,
    user_agent text,
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX audit_events_recent ON audit_events (user_id, created_at DESC)`,
  // The runtime role can append to the audit log but never rewrite it.
  `REVOKE UPDATE, DELETE ON audit_events FROM mem_app`,

  `CREATE TABLE oidc_payloads (
    id text NOT NULL,
    type text NOT NULL,
    payload jsonb NOT NULL,
    grant_id text,
    user_code text,
    uid text,
    expires_at timestamptz,
    consumed_at timestamptz,
    PRIMARY KEY (id, type)
  )`,
  `CREATE INDEX oidc_payloads_grant ON oidc_payloads (grant_id)`,
  `CREATE INDEX oidc_payloads_user_code ON oidc_payloads (user_code)`,
  `CREATE INDEX oidc_payloads_uid ON oidc_payloads (uid)`,
  `CREATE INDEX oidc_payloads_expires ON oidc_payloads (expires_at)`,
];

export const initial: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    for (const statement of statements) {
      await sql.raw(statement).execute(db);
    }
  },
};
