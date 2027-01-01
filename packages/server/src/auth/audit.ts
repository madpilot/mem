import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';

export enum AuditEventType {
  OwnerBootstrapped = 'owner.bootstrapped',
  LoginSucceeded = 'login.succeeded',
  LoginFailed = 'login.failed',
  RecoveryCodeUsed = 'recovery_code.used',
  GrantCreated = 'grant.created',
  GrantRevoked = 'grant.revoked',
  PasskeyRegistered = 'passkey.registered',
  PasskeyRegistrationFailed = 'passkey.registration_failed',
  PasskeyRemoved = 'passkey.removed',
}

/** How someone signed in, recorded on login events. */
export enum LoginMethod {
  Password = 'password',
  Passkey = 'passkey',
}

/** Where a request came from, for the audit log. */
export type RequestOrigin = {
  ip: string | null;
  userAgent: string | null;
};

export type AuditEvent = RequestOrigin & {
  type: AuditEventType;
  userId: string | null;
  clientId: string | null;
  details?: Record<string, unknown>;
  /** When it happened. Defaults to the database's clock. */
  at?: Date;
};

export const recordAuditEvent = async (db: Kysely<Database>, event: AuditEvent): Promise<void> => {
  await db
    .insertInto('auditEvents')
    .values({
      type: event.type,
      userId: event.userId,
      clientId: event.clientId,
      ip: event.ip,
      userAgent: event.userAgent,
      details: JSON.stringify(event.details ?? {}),
      ...(event.at === undefined ? {} : { createdAt: event.at }),
    })
    .execute();
};
