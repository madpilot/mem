import { Secret, TOTP } from 'otpauth';

const PERIOD_SECONDS = 30;

/** Builds the TOTP generator for a base32 secret. */
export const totpFor = (secret: string, label: string): TOTP =>
  new TOTP({
    issuer: 'mem',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD_SECONDS,
    secret: Secret.fromBase32(secret),
  });

/** Creates a new random base32 TOTP secret. */
export const generateTotpSecret = (): string => new Secret({ size: 20 }).base32;

/**
 * Returns the time step a code belongs to, accepting the steps either side of now for clock
 * drift, or `undefined` if the code doesn't match.
 */
export const matchingStep = (totp: TOTP, code: string, now: Date): number | undefined => {
  const delta = totp.validate({ token: code, timestamp: now.getTime(), window: 1 });
  if (delta === null) {
    return undefined;
  }
  return Math.floor(now.getTime() / 1000 / PERIOD_SECONDS) + delta;
};
