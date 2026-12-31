import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Encrypts a secret for storage. The result holds the IV, the auth tag and the ciphertext. */
export const encryptSecret = (key: Buffer, plaintext: string): Buffer => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
};

/** Decrypts a secret from `encryptSecret`. Throws if it was tampered with. */
export const decryptSecret = (key: Buffer, stored: Buffer): string => {
  const iv = stored.subarray(0, IV_BYTES);
  const tag = stored.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(stored.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
};

const RECOVERY_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Generates recovery codes like `k7mqp-2xwtr`, with 50 bits of entropy each. */
export const generateRecoveryCodes = (count: number): Array<string> =>
  Array.from({ length: count }, () => {
    const characters = Array.from(randomBytes(10), (byte) =>
      RECOVERY_CODE_ALPHABET.charAt(byte % RECOVERY_CODE_ALPHABET.length),
    ).join('');
    return `${characters.slice(0, 5)}-${characters.slice(5)}`;
  });

/**
 * Hashes a recovery code for storage. The codes are random, not chosen by a person, so a fast hash
 * is enough: there's no dictionary to guess from.
 */
export const hashRecoveryCode = (code: string): string =>
  createHash('sha256')
    .update(code.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .digest('hex');
