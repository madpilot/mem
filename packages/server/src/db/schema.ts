import type { ColumnType, Generated } from 'kysely';
import type { AdapterPayload } from 'oidc-provider';

// Types for Kysely, in camelCase. The CamelCasePlugin maps them to the snake_case columns the
// migrations create. See docs/design/data-model.md for what each table holds.

/** A `timestamptz` column. Read as a Date; written as a Date or an RFC 3339 string. */
type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** A `timestamptz` column that defaults to now(). */
type CreatedAt = ColumnType<Date, Date | string | undefined, Date | string>;

/** A `date` column, as `YYYY-MM-DD`. */
type LocalDate = string;

/** A `time` column, as `HH:MM:SS`. */
type LocalTime = string;

/** A `bigint` column. node-postgres returns it as a string to avoid losing precision. */
type BigIntString = ColumnType<string, string | number | bigint, string | number | bigint>;

/** The HLC stamp of the last write to each field. */
export type FieldClocks = Record<string, string>;

/** Columns every synced table has. The touch trigger sets `seq` and `updatedAt` on every write. */
type SyncColumns = {
  seq: ColumnType<string, never, never>;
  fieldClocks: Generated<FieldClocks>;
  createdAt: CreatedAt;
  updatedAt: ColumnType<Date, never, never>;
  deletedAt: Timestamp | null;
};

export enum RecurrenceBasis {
  Schedule = 'schedule',
  Completion = 'completion',
}

export enum AlarmKind {
  Absolute = 'absolute',
  Relative = 'relative',
  Location = 'location',
}

export enum AlarmAnchor {
  Do = 'do',
  Deadline = 'deadline',
}

export enum LocationTrigger {
  Arrive = 'arrive',
  Leave = 'leave',
}

export enum DevicePlatform {
  Ios = 'ios',
  Watchos = 'watchos',
}

export enum ApnsEnvironment {
  Sandbox = 'sandbox',
  Production = 'production',
}

export type UsersTable = {
  id: Generated<string>;
  displayName: string;
  passwordHash: string | null;
  createdAt: CreatedAt;
};

export type CategoriesTable = SyncColumns & {
  id: Generated<string>;
  userId: string;
  parentId: string | null;
  name: string;
  position: string;
  isInbox: Generated<boolean>;
  archivedAt: Timestamp | null;
};

export type TasksTable = SyncColumns & {
  id: Generated<string>;
  userId: string;
  categoryId: string;
  parentTaskId: string | null;
  title: string;
  notes: string | null;
  priority: Generated<number>;
  position: string;
  doDate: LocalDate | null;
  doTime: LocalTime | null;
  doInstant: Timestamp | null;
  deadlineDate: LocalDate | null;
  deadlineTime: LocalTime | null;
  deadlineInstant: Timestamp | null;
  completedAt: Timestamp | null;
  recurrenceRule: string | null;
  recurrenceBasis: RecurrenceBasis | null;
  rawInput: string | null;
  inputAt: Timestamp | null;
  inputTz: string | null;
  needsParse: Generated<boolean>;
};

export type PlacesTable = SyncColumns & {
  id: Generated<string>;
  userId: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  radiusM: number;
};

export type AlarmsTable = SyncColumns & {
  id: Generated<string>;
  userId: string;
  taskId: string;
  kind: AlarmKind;
  atDate: LocalDate | null;
  atTime: LocalTime | null;
  atInstant: Timestamp | null;
  relativeAnchor: AlarmAnchor | null;
  relativeOffsetMinutes: number | null;
  placeId: string | null;
  locationTrigger: LocationTrigger | null;
  isPriority: Generated<boolean>;
  snoozedUntil: Timestamp | null;
};

export type FocusProfilesTable = SyncColumns & {
  id: Generated<string>;
  userId: string;
  name: string;
  hiddenCategoryIds: Generated<Array<string>>;
  notifyOnActivate: Generated<boolean>;
};

export type PasskeysTable = {
  id: Generated<string>;
  userId: string;
  credentialId: Buffer;
  publicKey: Buffer;
  signCount: ColumnType<string, string | number | bigint | undefined, string | number | bigint>;
  transports: Generated<Array<string>>;
  name: string;
  createdAt: CreatedAt;
  lastUsedAt: Timestamp | null;
};

export type TotpSecretsTable = {
  userId: string;
  secretEncrypted: Buffer;
  confirmedAt: Timestamp | null;
  lastUsedStep: BigIntString | null;
};

export enum ChallengePurpose {
  Register = 'register',
  Authenticate = 'authenticate',
}

export type WebauthnChallengesTable = {
  id: Generated<string>;
  interactionUid: string;
  purpose: ChallengePurpose;
  challenge: string;
  /** Who is enrolling. Set for registration; unknown when signing in. */
  userId: string | null;
  expiresAt: Timestamp;
};

export type RecoveryCodesTable = {
  id: Generated<string>;
  userId: string;
  codeHash: string;
  usedAt: Timestamp | null;
};

export type WebSessionsTable = {
  id: Generated<string>;
  userId: string;
  sessionHash: string;
  tokensEncrypted: Buffer;
  userAgent: string | null;
  ip: string | null;
  createdAt: CreatedAt;
  lastSeenAt: CreatedAt;
  expiresAt: Timestamp;
};

export type PushDevicesTable = {
  id: Generated<string>;
  userId: string;
  grantId: string;
  platform: DevicePlatform;
  apnsToken: string;
  apnsEnvironment: ApnsEnvironment;
  createdAt: CreatedAt;
  lastSeenAt: CreatedAt;
};

export type AuditEventsTable = {
  id: Generated<string>;
  userId: string | null;
  type: string;
  clientId: string | null;
  ip: string | null;
  userAgent: string | null;
  details: ColumnType<Record<string, unknown>, string | undefined, string>;
  createdAt: CreatedAt;
};

export type OidcPayloadsTable = {
  id: string;
  type: string;
  // Written as a JSON string, so any payload shape oidc-provider stores round-trips unchanged.
  payload: ColumnType<AdapterPayload, string, string>;
  grantId: string | null;
  userCode: string | null;
  uid: string | null;
  expiresAt: Timestamp | null;
  consumedAt: Timestamp | null;
};

export type SyncHorizonsTable = {
  userId: string;
  /** A `bigint`, which node-postgres reads as a string. */
  purgedSeq: ColumnType<string, string, string>;
};

/** Every table in the `mem` schema. */
export type Database = {
  users: UsersTable;
  categories: CategoriesTable;
  tasks: TasksTable;
  places: PlacesTable;
  alarms: AlarmsTable;
  focusProfiles: FocusProfilesTable;
  passkeys: PasskeysTable;
  totpSecrets: TotpSecretsTable;
  webauthnChallenges: WebauthnChallengesTable;
  recoveryCodes: RecoveryCodesTable;
  webSessions: WebSessionsTable;
  pushDevices: PushDevicesTable;
  auditEvents: AuditEventsTable;
  oidcPayloads: OidcPayloadsTable;
  syncHorizons: SyncHorizonsTable;
};
