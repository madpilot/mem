import { hash, verify } from '@node-rs/argon2';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import { decryptSecret, hashRecoveryCode } from './crypto.js';
import { matchingStep, totpFor } from './totp.js';

export enum LoginOutcome {
  Succeeded = 'succeeded',
  Failed = 'failed',
}

export enum SecondFactor {
  Totp = 'totp',
  RecoveryCode = 'recoveryCode',
}

export type LoginAttempt = {
  password: string;
  /** A 6-digit TOTP code, or a recovery code. */
  code: string;
  now: Date;
};

export type LoginResult =
  | { outcome: LoginOutcome.Succeeded; userId: string; secondFactor: SecondFactor }
  | { outcome: LoginOutcome.Failed; userId: string | null };

const TOTP_CODE = /^\d{6}$/;
// Verified when there's no account, so a failed login takes as long either way.
const dummyHash = hash('mem-no-account');

/**
 * Checks a password and a second factor. Both must match. A failure never says which one was
 * wrong. A TOTP code can't be used twice, and a recovery code is spent when it's used.
 */
export const verifyLogin = async (
  db: Kysely<Database>,
  totpKey: Buffer,
  attempt: LoginAttempt,
): Promise<LoginResult> => {
  const user = await db
    .selectFrom('users')
    .select(['id', 'displayName', 'passwordHash'])
    .executeTakeFirst();

  const passwordMatches = await verify(
    user?.passwordHash ?? (await dummyHash),
    attempt.password,
  ).catch(() => false);
  if (user === undefined || !passwordMatches) {
    return { outcome: LoginOutcome.Failed, userId: user?.id ?? null };
  }

  const code = attempt.code.trim();
  if (TOTP_CODE.test(code)) {
    const used = await useTotpCode(db, totpKey, user.id, user.displayName, code, attempt.now);
    return used
      ? { outcome: LoginOutcome.Succeeded, userId: user.id, secondFactor: SecondFactor.Totp }
      : { outcome: LoginOutcome.Failed, userId: user.id };
  }

  const spent = await db
    .updateTable('recoveryCodes')
    .set({ usedAt: attempt.now })
    .where('userId', '=', user.id)
    .where('codeHash', '=', hashRecoveryCode(code))
    .where('usedAt', 'is', null)
    .returning('id')
    .executeTakeFirst();
  return spent === undefined
    ? { outcome: LoginOutcome.Failed, userId: user.id }
    : { outcome: LoginOutcome.Succeeded, userId: user.id, secondFactor: SecondFactor.RecoveryCode };
};

const useTotpCode = async (
  db: Kysely<Database>,
  totpKey: Buffer,
  userId: string,
  label: string,
  code: string,
  now: Date,
): Promise<boolean> => {
  const secret = await db
    .selectFrom('totpSecrets')
    .select(['secretEncrypted'])
    .where('userId', '=', userId)
    .where('confirmedAt', 'is not', null)
    .executeTakeFirst();
  if (secret === undefined) {
    return false;
  }

  const step = matchingStep(
    totpFor(decryptSecret(totpKey, secret.secretEncrypted), label),
    code,
    now,
  );
  if (step === undefined) {
    return false;
  }

  // Only a later step than the last one used is accepted, so a code seen over someone's shoulder
  // can't be replayed in the same window.
  const claimed = await db
    .updateTable('totpSecrets')
    .set({ lastUsedStep: step })
    .where('userId', '=', userId)
    .where((eb) => eb.or([eb('lastUsedStep', 'is', null), eb('lastUsedStep', '<', String(step))]))
    .returning('userId')
    .executeTakeFirst();
  return claimed !== undefined;
};
