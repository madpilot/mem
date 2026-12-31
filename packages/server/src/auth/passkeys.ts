import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { Kysely } from 'kysely';
import { ChallengePurpose } from '../db/schema.js';
import type { Database } from '../db/schema.js';

/** The site passkeys are created for. Its ID is the public hostname. */
export type RelyingParty = {
  id: string;
  origin: string;
  name: string;
};

export const relyingParty = (publicUrl: URL): RelyingParty => ({
  id: publicUrl.hostname,
  origin: publicUrl.origin,
  name: 'mem',
});

export enum PasskeyOutcome {
  Succeeded = 'succeeded',
  Failed = 'failed',
  /** There was no challenge to answer, or it had expired. */
  Expired = 'expired',
}

export type RegistrationResult =
  | { outcome: PasskeyOutcome.Succeeded; userId: string; passkeyId: string }
  | { outcome: PasskeyOutcome.Failed; userId: string; reason: string }
  | { outcome: PasskeyOutcome.Expired };

export type AuthenticationResult =
  | { outcome: PasskeyOutcome.Succeeded; userId: string; passkeyId: string }
  | { outcome: PasskeyOutcome.Failed; userId: string | null; reason: string }
  | { outcome: PasskeyOutcome.Expired };

export type ChallengeScope = {
  interactionUid: string;
  now: Date;
};

export type Registration = ChallengeScope & {
  response: RegistrationResponseJSON;
  name: string;
};

export type Authentication = ChallengeScope & {
  response: AuthenticationResponseJSON;
};

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Passkey registration and sign-in. Challenges are kept in the database against the sign-in's
 * interaction, so they survive a restart and can each be answered once.
 */
export class Passkeys {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly rp: RelyingParty,
  ) {}

  async count(userId: string): Promise<number> {
    const { count } = await this.db
      .selectFrom('passkeys')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('userId', '=', userId)
      .executeTakeFirstOrThrow();
    return Number(count);
  }

  /**
   * Starts enrolling a passkey. Only call this once the person has signed in another way: the
   * stored challenge is what lets them register, or skip, without signing in again.
   */
  async startRegistration(
    scope: ChallengeScope,
    userId: string,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const user = await this.db
      .selectFrom('users')
      .select('displayName')
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    const existing = await this.db
      .selectFrom('passkeys')
      .select(['credentialId', 'transports'])
      .where('userId', '=', userId)
      .execute();

    const options = await generateRegistrationOptions({
      rpName: this.rp.name,
      rpID: this.rp.id,
      userID: new TextEncoder().encode(userId),
      userName: user.displayName,
      userDisplayName: user.displayName,
      timeout: CHALLENGE_TTL_MS,
      attestationType: 'none',
      excludeCredentials: existing.map((passkey) => ({
        id: passkey.credentialId.toString('base64url'),
        transports: passkey.transports,
      })),
      // Sign-in asks for no username, so the authenticator must store the credential.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await this.storeChallenge(scope, ChallengePurpose.Register, options.challenge, userId);
    return options;
  }

  async finishRegistration(registration: Registration): Promise<RegistrationResult> {
    const challenge = await this.consumeChallenge(registration, ChallengePurpose.Register);
    const userId = challenge?.userId ?? null;
    if (challenge === undefined || userId === null) {
      return { outcome: PasskeyOutcome.Expired };
    }

    const verification = await verifyRegistrationResponse({
      response: registration.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.id,
      requireUserVerification: true,
    }).catch((error: unknown) => errorMessage(error));
    if (typeof verification === 'string') {
      return { outcome: PasskeyOutcome.Failed, userId, reason: verification };
    }
    if (!verification.verified) {
      return { outcome: PasskeyOutcome.Failed, userId, reason: 'Registration not verified' };
    }

    const { credential } = verification.registrationInfo;
    const passkey = await this.db
      .insertInto('passkeys')
      .values({
        userId,
        credentialId: Buffer.from(credential.id, 'base64url'),
        publicKey: Buffer.from(credential.publicKey),
        signCount: credential.counter,
        transports: credential.transports ?? [],
        name: registration.name,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { outcome: PasskeyOutcome.Succeeded, userId, passkeyId: passkey.id };
  }

  /** Spends an enrolment challenge without registering, returning who was enrolling. */
  async skipRegistration(scope: ChallengeScope): Promise<string | undefined> {
    const challenge = await this.consumeChallenge(scope, ChallengePurpose.Register);
    return challenge?.userId ?? undefined;
  }

  async startAuthentication(scope: ChallengeScope): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const options = await generateAuthenticationOptions({
      rpID: this.rp.id,
      timeout: CHALLENGE_TTL_MS,
      userVerification: 'required',
    });
    await this.storeChallenge(scope, ChallengePurpose.Authenticate, options.challenge, null);
    return options;
  }

  async finishAuthentication(authentication: Authentication): Promise<AuthenticationResult> {
    const challenge = await this.consumeChallenge(authentication, ChallengePurpose.Authenticate);
    if (challenge === undefined) {
      return { outcome: PasskeyOutcome.Expired };
    }

    const passkey = await this.db
      .selectFrom('passkeys')
      .select(['id', 'userId', 'credentialId', 'publicKey', 'signCount', 'transports'])
      .where('credentialId', '=', Buffer.from(authentication.response.id, 'base64url'))
      .executeTakeFirst();
    if (passkey === undefined) {
      return { outcome: PasskeyOutcome.Failed, userId: null, reason: 'Unknown credential' };
    }

    const verification = await verifyAuthenticationResponse({
      response: authentication.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.id,
      credential: {
        id: passkey.credentialId.toString('base64url'),
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.signCount),
        transports: passkey.transports,
      },
      requireUserVerification: true,
    }).catch((error: unknown) => errorMessage(error));
    if (typeof verification === 'string') {
      return { outcome: PasskeyOutcome.Failed, userId: passkey.userId, reason: verification };
    }
    if (!verification.verified) {
      return {
        outcome: PasskeyOutcome.Failed,
        userId: passkey.userId,
        reason: 'Assertion not verified',
      };
    }

    await this.db
      .updateTable('passkeys')
      .set({
        signCount: verification.authenticationInfo.newCounter,
        lastUsedAt: authentication.now,
      })
      .where('id', '=', passkey.id)
      .execute();
    return { outcome: PasskeyOutcome.Succeeded, userId: passkey.userId, passkeyId: passkey.id };
  }

  private async storeChallenge(
    scope: ChallengeScope,
    purpose: ChallengePurpose,
    challenge: string,
    userId: string | null,
  ): Promise<void> {
    const expiresAt = new Date(scope.now.getTime() + CHALLENGE_TTL_MS);
    await this.db
      .insertInto('webauthnChallenges')
      .values({ interactionUid: scope.interactionUid, purpose, challenge, userId, expiresAt })
      .onConflict((conflict) =>
        conflict
          .columns(['interactionUid', 'purpose'])
          .doUpdateSet({ challenge, userId, expiresAt }),
      )
      .execute();
  }

  // Deleted whether or not it has expired, so a stale challenge can't linger to be tried again.
  private async consumeChallenge(scope: ChallengeScope, purpose: ChallengePurpose) {
    const row = await this.db
      .deleteFrom('webauthnChallenges')
      .where('interactionUid', '=', scope.interactionUid)
      .where('purpose', '=', purpose)
      .returning(['challenge', 'userId', 'expiresAt'])
      .executeTakeFirst();
    if (row === undefined || row.expiresAt <= scope.now) {
      return undefined;
    }
    return row;
  }
}
