import { hash } from '@node-rs/argon2';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import { AuditEventType, recordAuditEvent } from './audit.js';
import { encryptSecret, generateRecoveryCodes, hashRecoveryCode } from './crypto.js';

const RECOVERY_CODE_COUNT = 10;
const MINIMUM_PASSWORD_LENGTH = 12;

export type OwnerDetails = {
  displayName: string;
  password: string;
  /** A base32 TOTP secret the owner has already confirmed in their authenticator app. */
  totpSecret: string;
};

export type BootstrappedOwner = {
  userId: string;
  /** Shown to the owner once. Only their hashes are stored. */
  recoveryCodes: Array<string>;
};

/** Thrown when bootstrapping would create a second account, or the password is too short. */
export class OwnerBootstrapError extends Error {
  override name = 'OwnerBootstrapError';
}

/**
 * Creates the one account, with its Inbox, its TOTP secret and recovery codes. mem has no sign-up,
 * so this is the only way an account is created.
 */
export const bootstrapOwner = async (
  db: Kysely<Database>,
  totpKey: Buffer,
  owner: OwnerDetails,
): Promise<BootstrappedOwner> => {
  if (owner.password.length < MINIMUM_PASSWORD_LENGTH) {
    throw new OwnerBootstrapError(
      `The password must be at least ${String(MINIMUM_PASSWORD_LENGTH)} characters`,
    );
  }

  const passwordHash = await hash(owner.password);
  const recoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);

  const userId = await db.transaction().execute(async (trx) => {
    // Serialises concurrent bootstraps, so two can't both see an empty table.
    await trx.selectFrom('users').select('id').forUpdate().execute();
    const existing = await trx.selectFrom('users').select('id').executeTakeFirst();
    if (existing !== undefined) {
      throw new OwnerBootstrapError('An owner already exists');
    }

    const user = await trx
      .insertInto('users')
      .values({ displayName: owner.displayName, passwordHash })
      .returning('id')
      .executeTakeFirstOrThrow();

    await trx
      .insertInto('categories')
      .values({ userId: user.id, name: 'Inbox', position: 'a0', parentId: null, isInbox: true })
      .execute();

    await trx
      .insertInto('totpSecrets')
      .values({
        userId: user.id,
        secretEncrypted: encryptSecret(totpKey, owner.totpSecret),
        confirmedAt: new Date(),
        lastUsedStep: null,
      })
      .execute();

    await trx
      .insertInto('recoveryCodes')
      .values(
        recoveryCodes.map((code) => ({
          userId: user.id,
          codeHash: hashRecoveryCode(code),
          usedAt: null,
        })),
      )
      .execute();

    await recordAuditEvent(trx, {
      type: AuditEventType.OwnerBootstrapped,
      userId: user.id,
      clientId: null,
      ip: null,
      userAgent: null,
    });

    return user.id;
  });

  return { userId, recoveryCodes };
};
