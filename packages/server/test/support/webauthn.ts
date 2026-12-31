import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoCBOR } from '@simplewebauthn/server/helpers';

// Authenticator data flags, from the WebAuthn spec.
const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const ATTESTED_CREDENTIAL_DATA = 0x40;

// COSE key parameters for an ES256 public key.
const COSE_KEY_TYPE = 1;
const COSE_ALGORITHM = 3;
const COSE_CURVE = -1;
const COSE_X = -2;
const COSE_Y = -3;
const COSE_EC2 = 2;
const COSE_ES256 = -7;
const COSE_P256 = 1;

const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest();

const uint32 = (value: number): Buffer => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
};

const uint16 = (value: number): Buffer => {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value);
  return buffer;
};

const isCreationOptions = (value: unknown): value is PublicKeyCredentialCreationOptionsJSON =>
  typeof value === 'object' &&
  value !== null &&
  'challenge' in value &&
  typeof value.challenge === 'string';

/** Reads the registration options the enrolment page hands to the browser script. */
export const enrolmentOptions = (html: string): PublicKeyCredentialCreationOptionsJSON => {
  const match = /data-options="([^"]+)"/.exec(html);
  const parsed: unknown = JSON.parse(
    (match?.[1] ?? 'null').replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
  );
  if (!isCreationOptions(parsed)) {
    throw new Error(`No passkey enrolment in: ${html}`);
  }
  return parsed;
};

export type CeremonyOverrides = {
  /** The origin the browser reports. Defaults to the authenticator's own. */
  origin?: string;
  /** The user handle an assertion carries. Defaults to the one the credential was created with. */
  userHandle?: string;
};

/**
 * A platform authenticator in software. It produces the same JSON a browser's `toJSON()` would,
 * with `none` attestation and user verification, so the server's real verification runs on it.
 */
export class FakeAuthenticator {
  readonly credentialId = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  private counter = 0;
  private userHandle: string | undefined;

  constructor(
    private readonly origin: string,
    private readonly rpId: string,
  ) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = pair.privateKey;
    this.publicKey = pair.publicKey;
  }

  register(
    options: PublicKeyCredentialCreationOptionsJSON,
    overrides: CeremonyOverrides = {},
  ): RegistrationResponseJSON {
    this.userHandle = options.user.id;
    const clientDataJSON = this.clientData('webauthn.create', options.challenge, overrides);
    const authData = Buffer.concat([
      this.authenticatorDataHeader(USER_PRESENT + USER_VERIFIED + ATTESTED_CREDENTIAL_DATA),
      Buffer.alloc(16),
      uint16(this.credentialId.length),
      this.credentialId,
      Buffer.from(this.cosePublicKey()),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Map<string, string> | Uint8Array>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, string>()],
        ['authData', new Uint8Array(authData)],
      ]),
    );

    return {
      id: this.credentialId.toString('base64url'),
      rawId: this.credentialId.toString('base64url'),
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        attestationObject: Buffer.from(attestationObject).toString('base64url'),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    };
  }

  assert(
    options: PublicKeyCredentialRequestOptionsJSON,
    overrides: CeremonyOverrides = {},
  ): AuthenticationResponseJSON {
    this.counter += 1;
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, overrides);
    const authenticatorData = this.authenticatorDataHeader(USER_PRESENT + USER_VERIFIED);
    const signature = sign(
      'sha256',
      Buffer.concat([authenticatorData, sha256(clientDataJSON)]),
      this.privateKey,
    );

    const userHandle = overrides.userHandle ?? this.userHandle;
    return {
      id: this.credentialId.toString('base64url'),
      rawId: this.credentialId.toString('base64url'),
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
        ...(userHandle === undefined ? {} : { userHandle }),
      },
      clientExtensionResults: {},
    };
  }

  private clientData(type: string, challenge: string, overrides: CeremonyOverrides): Buffer {
    return Buffer.from(
      JSON.stringify({
        type,
        challenge,
        origin: overrides.origin ?? this.origin,
        crossOrigin: false,
      }),
    );
  }

  private authenticatorDataHeader(flags: number): Buffer {
    return Buffer.concat([sha256(this.rpId), Buffer.from([flags]), uint32(this.counter)]);
  }

  private cosePublicKey(): Uint8Array {
    const jwk = this.publicKey.export({ format: 'jwk' });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [COSE_KEY_TYPE, COSE_EC2],
        [COSE_ALGORITHM, COSE_ES256],
        [COSE_CURVE, COSE_P256],
        [COSE_X, new Uint8Array(Buffer.from(jwk.x ?? '', 'base64url'))],
        [COSE_Y, new Uint8Array(Buffer.from(jwk.y ?? '', 'base64url'))],
      ]),
    );
  }
}
