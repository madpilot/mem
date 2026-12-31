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

/**
 * Which factor a failed login got wrong. It's recorded for the lockout and never shown: telling
 * the person would confirm a guessed password.
 */
export enum FailedFactor {
  Password = 'password',
  SecondFactor = 'secondFactor',
}

export type LoginResult =
  | { outcome: LoginOutcome.Succeeded; userId: string; secondFactor: SecondFactor }
  | { outcome: LoginOutcome.Failed; userId: string | null; failedFactor: FailedFactor };

const TOTP_CODE = /^\d{6}$/;
// Verified when there's no account, so a failed login takes as long either way.
const dummyHash = hash('mem-no-account');

/** A second factor that matched, ready to be spent. */
type FactorMatch =
  | { secondFactor: SecondFactor.Totp; step: number }
  | { secondFactor: SecondFactor.RecoveryCode; recoveryCodeId: string };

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
  if (user === undefined) {
    return { outcome: LoginOutcome.Failed, userId: null, failedFactor: FailedFactor.Password };
  }

  // Checked whatever the password's result, so a wrong password takes as long as a right one with
  // a wrong code. Otherwise the response time would confirm a guessed password.
  const factor = await matchSecondFactor(db, totpKey, user, attempt.code.trim(), attempt.now);
  if (!passwordMatches) {
    return { outcome: LoginOutcome.Failed, userId: user.id, failedFactor: FailedFactor.Password };
  }
  if (factor === undefined) {
    return {
      outcome: LoginOutcome.Failed,
      userId: user.id,
      failedFactor: FailedFactor.SecondFactor,
    };
  }

  const spent = await spendSecondFactor(db, user.id, factor, attempt.now);
  return spent
    ? { outcome: LoginOutcome.Succeeded, userId: user.id, secondFactor: factor.secondFactor }
    : { outcome: LoginOutcome.Failed, userId: user.id, failedFactor: FailedFactor.SecondFactor };
};

type LoginUser = {
  id: string;
  displayName: string;
};

// Reads only. Nothing is spent until both factors are known to match.
const matchSecondFactor = async (
  db: Kysely<Database>,
  totpKey: Buffer,
  user: LoginUser,
  code: string,
  now: Date,
): Promise<FactorMatch | undefined> => {
  if (!TOTP_CODE.test(code)) {
    const recoveryCode = await db
      .selectFrom('recoveryCodes')
      .select('id')
      .where('userId', '=', user.id)
      .where('codeHash', '=', hashRecoveryCode(code))
      .where('usedAt', 'is', null)
      .executeTakeFirst();
    return recoveryCode === undefined
      ? undefined
      : { secondFactor: SecondFactor.RecoveryCode, recoveryCodeId: recoveryCode.id };
  }

  const secret = await db
    .selectFrom('totpSecrets')
    .select(['secretEncrypted', 'lastUsedStep'])
    .where('userId', '=', user.id)
    .where('confirmedAt', 'is not', null)
    .executeTakeFirst();
  if (secret === undefined) {
    return undefined;
  }
  const step = matchingStep(
    totpFor(decryptSecret(totpKey, secret.secretEncrypted), user.displayName),
    code,
    now,
  );
  if (step === undefined || (secret.lastUsedStep !== null && Number(secret.lastUsedStep) >= step)) {
    return undefined;
  }
  return { secondFactor: SecondFactor.Totp, step };
};

// Each update only succeeds if the factor is still unspent, so two sign-ins racing with the same
// code can't both win.
const spendSecondFactor = async (
  db: Kysely<Database>,
  userId: string,
  factor: FactorMatch,
  now: Date,
): Promise<boolean> => {
  if (factor.secondFactor === SecondFactor.RecoveryCode) {
    const spent = await db
      .updateTable('recoveryCodes')
      .set({ usedAt: now })
      .where('id', '=', factor.recoveryCodeId)
      .where('usedAt', 'is', null)
      .returning('id')
      .executeTakeFirst();
    return spent !== undefined;
  }

  // Only a later step than the last one used is accepted, so a code seen over someone's shoulder
  // can't be replayed in the same window.
  const claimed = await db
    .updateTable('totpSecrets')
    .set({ lastUsedStep: factor.step })
    .where('userId', '=', userId)
    .where((eb) =>
      eb.or([eb('lastUsedStep', 'is', null), eb('lastUsedStep', '<', String(factor.step))]),
    )
    .returning('userId')
    .executeTakeFirst();
  return claimed !== undefined;
};
