import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditEventType, LoginMethod } from '../src/auth/audit.js';
import { Browser, location, pkce } from './support/http.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, OWNER_PASSWORD, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';
import { FakeAuthenticator } from './support/webauthn.js';

const RP_ID = 'localhost';

type Redirect = { redirectTo: string };

let database: TestDatabase;
let server: TestServer;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

const browser = () => new Browser(server.app, ORIGIN);

const startAuthorization = async (session: Browser): Promise<string> => {
  const params = new URLSearchParams({
    client_id: 'mem-desktop',
    response_type: 'code',
    redirect_uri: 'http://127.0.0.1:5555/oauth/callback',
    scope: 'tasks:read',
    code_challenge: pkce().challenge,
    code_challenge_method: 'S256',
  });
  return location(await session.get(`/oauth/auth?${params.toString()}`));
};

const passwordSignIn = (session: Browser, interaction: string) =>
  session.postForm(`${interaction}/login`, {
    password: OWNER_PASSWORD,
    code: server.nextTotpCode(),
  });

const isCreationOptions = (value: unknown): value is PublicKeyCredentialCreationOptionsJSON =>
  typeof value === 'object' &&
  value !== null &&
  'challenge' in value &&
  typeof value.challenge === 'string';

/** Reads the registration options the enrolment page hands to the browser script. */
const enrolmentOptions = (html: string): PublicKeyCredentialCreationOptionsJSON => {
  const match = /data-options="([^"]+)"/.exec(html);
  const parsed: unknown = JSON.parse(
    (match?.[1] ?? 'null').replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
  );
  if (!isCreationOptions(parsed)) {
    throw new Error(`No passkey enrolment in: ${html}`);
  }
  return parsed;
};

const signInOptions = async (session: Browser, interaction: string) =>
  (
    await session.postJson(`${interaction}/passkey/options`, {})
  ).json<PublicKeyCredentialRequestOptionsJSON>();

const storedPasskeys = () =>
  database.app.selectFrom('passkeys').select(['name', 'signCount', 'lastUsedAt']).execute();

const latestAudit = (type: AuditEventType) =>
  database.app
    .selectFrom('auditEvents')
    .select('details')
    .where('type', '=', type)
    .orderBy('id', 'desc')
    .executeTakeFirstOrThrow();

describe('before a passkey is registered', () => {
  let session: Browser;
  let interaction: string;

  beforeEach(async () => {
    session = browser();
    interaction = await startAuthorization(session);
  });

  it('offers to add one after a password sign-in', async () => {
    const response = await passwordSignIn(session, interaction);

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Add a passkey?');
    expect(enrolmentOptions(response.body).authenticatorSelection).toMatchObject({
      residentKey: 'required',
      userVerification: 'required',
    });
  });

  describe('when the offer is declined', () => {
    it('finishes signing in', async () => {
      await passwordSignIn(session, interaction);

      const response = await session.postForm(`${interaction}/passkey/skip`, {});

      expect(response.statusCode).toBe(303);
      expect(location(response)).toContain('/oauth/auth/');
    });
  });

  describe('when the offer is declined without a password sign-in', () => {
    it('refuses', async () => {
      const response = await session.postForm(`${interaction}/passkey/skip`, {});

      expect(response.statusCode).toBe(400);
    });
  });

  describe('when the registration was made for another origin', () => {
    it('refuses it and stores nothing', async () => {
      const page = await passwordSignIn(session, interaction);
      const credential = new FakeAuthenticator(ORIGIN, RP_ID).register(
        enrolmentOptions(page.body),
        { origin: 'https://evil.example' },
      );

      const response = await session.postJson(`${interaction}/passkey/register`, {
        name: 'Phishing',
        credential,
      });

      expect(response.statusCode).toBe(400);
      expect(await storedPasskeys()).toEqual([]);
    });
  });

  describe('when a passkey sign-in is attempted', () => {
    it('refuses it', async () => {
      const authenticator = new FakeAuthenticator(ORIGIN, RP_ID);
      const options = await signInOptions(session, interaction);

      const response = await session.postJson(
        `${interaction}/passkey/verify`,
        authenticator.assert(options),
      );

      expect(response.statusCode).toBe(401);
    });
  });
});

describe('after a passkey is registered', () => {
  const authenticator = new FakeAuthenticator(ORIGIN, RP_ID);
  let registration: Redirect;

  beforeAll(async () => {
    const session = browser();
    const interaction = await startAuthorization(session);
    const page = await passwordSignIn(session, interaction);
    const response = await session.postJson(`${interaction}/passkey/register`, {
      name: 'Laptop',
      credential: authenticator.register(enrolmentOptions(page.body)),
    });
    registration = response.json<Redirect>();
  });

  it('finishes the sign-in that registered it', () => {
    expect(registration.redirectTo).toContain('/oauth/auth/');
  });

  it('stores it under the name given', async () => {
    expect(await storedPasskeys()).toEqual([
      expect.objectContaining({ name: 'Laptop', lastUsedAt: null }),
    ]);
  });

  it('records the registration in the audit log', async () => {
    const event = await latestAudit(AuditEventType.PasskeyRegistered);

    const [passkey] = await database.app.selectFrom('passkeys').select('id').execute();

    expect(event.details).toEqual({ passkeyId: passkey?.id });
  });

  it('no longer offers enrolment after a password sign-in', async () => {
    const session = browser();
    const interaction = await startAuthorization(session);

    const response = await passwordSignIn(session, interaction);

    expect(response.statusCode).toBe(303);
  });

  describe('signing in with it', () => {
    let session: Browser;
    let interaction: string;

    beforeEach(async () => {
      session = browser();
      interaction = await startAuthorization(session);
    });

    const verify = (body: unknown) => session.postJson(`${interaction}/passkey/verify`, body);

    it('finishes signing in and carries on to consent', async () => {
      const response = await verify(
        authenticator.assert(await signInOptions(session, interaction)),
      );
      const consent = location(await session.get(response.json<Redirect>().redirectTo));

      expect(response.statusCode).toBe(200);
      expect((await session.get(consent)).body).toContain('Allow access?');
    });

    it('records the sign count and when it was used', async () => {
      await verify(authenticator.assert(await signInOptions(session, interaction)));

      const [passkey] = await storedPasskeys();

      expect(Number(passkey?.signCount)).toBeGreaterThan(0);
      expect(passkey?.lastUsedAt).toBeInstanceOf(Date);
    });

    it('records the sign-in in the audit log', async () => {
      await verify(authenticator.assert(await signInOptions(session, interaction)));

      const event = await latestAudit(AuditEventType.LoginSucceeded);

      expect(event.details).toMatchObject({ method: LoginMethod.Passkey });
    });

    describe('when the assertion was made for another origin', () => {
      it('refuses it', async () => {
        const options = await signInOptions(session, interaction);

        const response = await verify(
          authenticator.assert(options, { origin: 'https://evil.example' }),
        );

        expect(response.statusCode).toBe(401);
      });
    });

    describe('when an assertion is replayed', () => {
      it('refuses it', async () => {
        const assertion = authenticator.assert(await signInOptions(session, interaction));
        await verify(assertion);

        const replaySession = browser();
        const replayInteraction = await startAuthorization(replaySession);
        await signInOptions(replaySession, replayInteraction);
        const response = await replaySession.postJson(
          `${replayInteraction}/passkey/verify`,
          assertion,
        );

        expect(response.statusCode).toBe(401);
      });
    });

    describe('with a passkey mem has never seen', () => {
      it('refuses it', async () => {
        const stranger = new FakeAuthenticator(ORIGIN, RP_ID);

        const response = await verify(stranger.assert(await signInOptions(session, interaction)));

        expect(response.statusCode).toBe(401);
      });
    });

    describe('when the challenge has expired', () => {
      it('refuses it', async () => {
        const options = await signInOptions(session, interaction);
        server.clock.advance(6 * 60);

        const response = await verify(authenticator.assert(options));

        expect(response.statusCode).toBe(400);
      });
    });

    describe('without asking for a challenge first', () => {
      it('refuses it', async () => {
        const response = await verify(authenticator.assert({ challenge: 'made-up', rpId: RP_ID }));

        expect(response.statusCode).toBe(400);
      });
    });
  });
});

describe('the passkey script', () => {
  it('is served from mem so the CSP allows it', async () => {
    const response = await browser().get('/assets/passkeys.js');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/javascript');
  });
});
