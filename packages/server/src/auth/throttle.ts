import { sql } from 'kysely';
import type { Expression, ExpressionBuilder, Kysely, SqlBool } from 'kysely';
import type { Database } from '../db/schema.js';
import { AuditEventType } from './audit.js';
import { FailedFactor } from './login.js';

export type LockoutLimits = {
  /** Consecutive failures allowed before the first lockout. */
  failuresBeforeLockout: number;
  /** The first lockout. Each failure after it doubles the wait. */
  firstLockoutSeconds: number;
  maxLockoutSeconds: number;
};

export type ThrottleQuery = {
  /** The client's address. Failures are counted for its whole network: see `clientNetwork`. */
  ip: string;
  now: Date;
};

type AuditFilter = (eb: ExpressionBuilder<Database, 'auditEvents'>) => Expression<SqlBool>;

// Written to match the expression index on audit_events, so the lookup uses it.
const sameNetwork =
  (ip: string): AuditFilter =>
  (eb) =>
    eb(sql`client_network(ip)`, '=', sql`client_network(${ip}::inet)`);

// Failures older than this are forgiven, even without a successful sign-in since.
const FAILURE_MEMORY_MS = 24 * 60 * 60 * 1000;

/**
 * Locks sign-in after repeated failures, with a wait that doubles on each further failure. It reads
 * the failures already in the audit log, so a restart doesn't reset it.
 *
 * Every failure counts against the client's network. The account is also locked, but only by
 * failures of the second factor, which need the right password: if wrong passwords counted, anyone
 * could keep the owner locked out by failing the form on purpose. Passkey sign-in is never locked
 * for the account, for the same reason.
 */
export class LoginThrottle {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly limits: LockoutLimits,
  ) {}

  /** When password sign-in reopens, or `undefined` if it's open now. */
  async passwordLockedUntil({ ip, now }: ThrottleQuery): Promise<Date | undefined> {
    const user = await this.db.selectFrom('users').select('id').executeTakeFirst();
    const byIp = await this.lockedUntil(sameNetwork(ip), now);
    const byAccount =
      user === undefined
        ? undefined
        : await this.lockedUntil(
            (eb) =>
              eb.and([
                eb('userId', '=', user.id),
                eb(sql<string>`details ->> 'failedFactor'`, '=', FailedFactor.SecondFactor),
              ]),
            now,
            (eb) => eb('userId', '=', user.id),
          );
    return latest(byIp, byAccount);
  }

  /** When passkey sign-in reopens for this address, or `undefined` if it's open now. */
  passkeyLockedUntil({ ip, now }: ThrottleQuery): Promise<Date | undefined> {
    return this.lockedUntil(sameNetwork(ip), now);
  }

  // Counts failures matching `failures` since the last success matching `successes`, which
  // defaults to the same filter.
  private async lockedUntil(
    failures: AuditFilter,
    now: Date,
    successes: AuditFilter = failures,
  ): Promise<Date | undefined> {
    const lastSuccess = await this.db
      .selectFrom('auditEvents')
      .select((eb) => eb.fn.max<Date | null>('createdAt').as('at'))
      .where('type', '=', AuditEventType.LoginSucceeded)
      .where(successes)
      .executeTakeFirst();

    const forgottenBefore = new Date(now.getTime() - FAILURE_MEMORY_MS);
    const lastSuccessAt = lastSuccess?.at ?? null;
    const since =
      lastSuccessAt !== null && lastSuccessAt > forgottenBefore ? lastSuccessAt : forgottenBefore;

    const recent = await this.db
      .selectFrom('auditEvents')
      .select((eb) => [
        eb.fn.countAll<string>().as('count'),
        eb.fn.max<Date | null>('createdAt').as('last'),
      ])
      .where('type', '=', AuditEventType.LoginFailed)
      .where('createdAt', '>', since)
      .where(failures)
      .executeTakeFirstOrThrow();

    const count = Number(recent.count);
    if (count < this.limits.failuresBeforeLockout || recent.last === null) {
      return undefined;
    }
    const doublings = count - this.limits.failuresBeforeLockout;
    const seconds = Math.min(
      this.limits.firstLockoutSeconds * 2 ** doublings,
      this.limits.maxLockoutSeconds,
    );
    const until = new Date(recent.last.getTime() + seconds * 1000);
    return until > now ? until : undefined;
  }
}

const latest = (a: Date | undefined, b: Date | undefined): Date | undefined => {
  if (a === undefined) {
    return b;
  }
  if (b === undefined) {
    return a;
  }
  return a > b ? a : b;
};
