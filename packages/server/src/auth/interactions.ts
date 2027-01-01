import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type Provider from 'oidc-provider';
import type { Database } from '../db/schema.js';
import { keepClient } from './adapter.js';
import { AuditEventType, LoginMethod, recordAuditEvent } from './audit.js';
import type { AuditEvent, RequestOrigin } from './audit.js';
import { LoginOutcome, SecondFactor, verifyLogin } from './login.js';
import { PasskeyOutcome } from './passkeys.js';
import type { Passkeys } from './passkeys.js';
import { Mutex } from './mutex.js';
import { normaliseIp } from './network.js';
import { isFirstParty } from './provider.js';
import { isApiScope } from './scopes.js';
import type { Scope } from './scopes.js';
import type { LoginThrottle } from './throttle.js';
import { consentPage, errorPage, loginPage, passkeyEnrolmentPage } from './views.js';
import type { RecentPasskey } from './views.js';

/** Returns the current time. Tests replace it to step through TOTP windows. */
export type Clock = () => Date;

export type InteractionDependencies = {
  db: Kysely<Database>;
  provider: Provider;
  totpKey: Buffer;
  passkeys: Passkeys;
  throttle: LoginThrottle;
  clock: Clock;
  /** The server's public origin. Form posts from anywhere else are refused. */
  origin: string;
};

type UidParams = { uid: string };
type LoginBody = { password: string; code: string };
// Browsers always send clientExtensionResults, but the schema doesn't require it, and the app's
// Ajv doesn't apply schema defaults. SimpleWebAuthn's types do require it.
type CredentialBody<RESPONSE extends { clientExtensionResults: object }> = Omit<
  RESPONSE,
  'clientExtensionResults'
> &
  Partial<Pick<RESPONSE, 'clientExtensionResults'>>;

type RegisterBody = { name?: string; credential: CredentialBody<RegistrationResponseJSON> };
type AuthenticationBody = CredentialBody<AuthenticationResponseJSON>;

const withExtensionResults = <RESPONSE extends { clientExtensionResults: object }>(
  credential: CredentialBody<RESPONSE>,
) => ({ ...credential, clientExtensionResults: credential.clientExtensionResults ?? {} });

const UID_PARAMS = {
  type: 'object',
  required: ['uid'],
  properties: { uid: { type: 'string', minLength: 1, maxLength: 128 } },
} as const;

const LOGIN_BODY = {
  type: 'object',
  required: ['password', 'code'],
  properties: {
    password: { type: 'string', maxLength: 1024 },
    code: { type: 'string', maxLength: 64 },
  },
} as const;

// Only the fields mem reads are listed. SimpleWebAuthn checks the rest when it verifies.
const credentialSchema = (response: Record<string, unknown>) =>
  ({
    type: 'object',
    required: ['id', 'rawId', 'type', 'response'],
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 1024 },
      rawId: { type: 'string', minLength: 1, maxLength: 1024 },
      type: { const: 'public-key' },
      response,
      clientExtensionResults: { type: 'object' },
    },
  }) as const;

const REGISTER_BODY = {
  type: 'object',
  required: ['credential'],
  properties: {
    name: { type: 'string', maxLength: 64 },
    credential: credentialSchema({
      type: 'object',
      required: ['clientDataJSON', 'attestationObject'],
      properties: {
        clientDataJSON: { type: 'string' },
        attestationObject: { type: 'string' },
        transports: { type: 'array', items: { type: 'string' }, maxItems: 16 },
      },
    }),
  },
} as const;

const AUTHENTICATION_BODY = credentialSchema({
  type: 'object',
  required: ['clientDataJSON', 'authenticatorData', 'signature'],
  properties: {
    clientDataJSON: { type: 'string' },
    authenticatorData: { type: 'string' },
    signature: { type: 'string' },
    userHandle: { type: 'string' },
  },
});

const EXPIRED = 'This sign-in has expired. Start again from your app.';
const LOGIN_FAILED = 'The password or code is incorrect.';
const PASSKEY_FAILED = 'That passkey could not be used to sign in.';
const PASSKEY_NOT_ADDED = 'The passkey could not be added. Try again, or choose Not now.';
const DEFAULT_PASSKEY_NAME = 'Passkey';

const PASSKEY_NOTICE_MS = 14 * 24 * 60 * 60 * 1000;

const secondsUntil = (until: Date, now: Date): number =>
  Math.ceil((until.getTime() - now.getTime()) / 1000);

const tooManyAttempts = (seconds: number): string => {
  const minutes = Math.ceil(seconds / 60);
  const wait = minutes === 1 ? '1 minute' : `${String(minutes)} minutes`;
  return `Too many failed sign-ins. Try again in ${wait}.`;
};

export const originOf = (request: FastifyRequest): RequestOrigin => ({
  ip: normaliseIp(request.ip),
  userAgent: request.headers['user-agent'] ?? null,
});

const isStringArray = (value: unknown): value is Array<string> =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isScopeMap = (value: unknown): value is Record<string, Array<string>> =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((scopes) => isStringArray(scopes));

// Where an app that registered itself will send the browser, so the owner can see whose site it is.
const thirdPartyRedirectHost = (params: Record<string, unknown>): string | undefined => {
  const { client_id: clientId, redirect_uri: redirectUri } = params;
  if (typeof clientId !== 'string' || isFirstParty(clientId) || typeof redirectUri !== 'string') {
    return undefined;
  }
  return URL.parse(redirectUri)?.host;
};

const sendHtml = (reply: FastifyReply, status: number, html: string) =>
  reply.code(status).type('text/html; charset=utf-8').send(html);

const sendError = (reply: FastifyReply, status: number, error: string) =>
  reply.code(status).send({ error });

/**
 * The sign-in and consent pages oidc-provider sends people to. Each step finishes by handing a
 * result back to oidc-provider, which redirects to the next step or back to the client.
 */
export const registerInteractions = (app: FastifyInstance, deps: InteractionDependencies) => {
  const { db, provider, totpKey, passkeys, throttle, clock, origin } = deps;

  // Stamped with the injected clock, because the throttle compares these times against it.
  // Each sign-in checks the lockout, verifies, then records the outcome. Run side by side, a burst
  // of attempts would all pass the check before the first failure was recorded, so they run one
  // at a time. There's one account and one server process, so an in-process lock is enough.
  const signIns = new Mutex();

  const audit = (event: AuditEvent) => recordAuditEvent(db, { ...event, at: clock() });

  const details = async (request: FastifyRequest<{ Params: UidParams }>, reply: FastifyReply) => {
    const interaction = await provider
      .interactionDetails(request.raw, reply.raw)
      .catch(() => undefined);
    return interaction?.uid === request.params.uid ? interaction : undefined;
  };

  const clientName = async (clientId: unknown): Promise<string> => {
    const client = typeof clientId === 'string' ? await provider.Client.find(clientId) : undefined;
    const name = client?.clientName ?? client?.clientId ?? 'An app';
    // An app that registered itself chose its own name, so the pages say so.
    return client !== undefined && isFirstParty(client.clientId)
      ? name
      : `${name} (unverified app)`;
  };

  // Sign-in and consent forms only make sense from mem's own pages. Checking Origin stops another
  // site submitting them in the background.
  const fromOwnOrigin = (request: FastifyRequest): boolean => {
    const requestOrigin = request.headers.origin;
    if (requestOrigin !== undefined) {
      return requestOrigin === origin;
    }
    return request.headers.referer?.startsWith(`${origin}/`) ?? false;
  };

  const resultUrl = (
    request: FastifyRequest,
    reply: FastifyReply,
    result: Parameters<Provider['interactionResult']>[2],
  ): Promise<string> =>
    // Merged so a consent result keeps the login from earlier in the same authorization, which the
    // check for apps that registered themselves looks for.
    provider.interactionResult(request.raw, reply.raw, result, {
      mergeWithLastSubmission: true,
    });

  const finish = async (
    request: FastifyRequest,
    reply: FastifyReply,
    result: Parameters<Provider['interactionResult']>[2],
  ) => reply.redirect(await resultUrl(request, reply, result), 303);

  const loginInteraction = async (
    request: FastifyRequest<{ Params: UidParams }>,
    reply: FastifyReply,
  ) => {
    const interaction = await details(request, reply);
    return interaction?.prompt.name === 'login' ? interaction : undefined;
  };

  const recentPasskeys = async (): Promise<Array<RecentPasskey>> => {
    const since = clock().getTime() - PASSKEY_NOTICE_MS;
    return (await passkeys.list()).filter((passkey) => passkey.createdAt.getTime() > since);
  };

  const clientIdOf = (params: Record<string, unknown>): string | null =>
    typeof params.client_id === 'string' ? params.client_id : null;

  app.addHook('preHandler', async (request, reply) => {
    // The matched route, not request.url: the router decodes the path, so /%69nteraction/... would
    // reach these handlers while slipping past a check on the raw URL.
    if (
      request.method === 'POST' &&
      (request.routeOptions.url ?? '').startsWith('/interaction/') &&
      !fromOwnOrigin(request)
    ) {
      await sendHtml(reply, 403, errorPage('This form must be sent from mem.'));
    }
  });

  app.get<{ Params: UidParams }>(
    '/interaction/:uid',
    { schema: { params: UID_PARAMS } },
    async (request, reply) => {
      const interaction = await details(request, reply);
      if (interaction === undefined) {
        return sendHtml(reply, 400, errorPage(EXPIRED));
      }

      const name = await clientName(interaction.params.client_id);
      if (interaction.prompt.name === 'login') {
        return sendHtml(
          reply,
          200,
          loginPage({
            uid: interaction.uid,
            clientName: name,
            recentPasskeys: await recentPasskeys(),
          }),
        );
      }

      const missing = interaction.prompt.details.missingResourceScopes;
      const scopes = new Set<Scope>();
      if (isScopeMap(missing)) {
        for (const scope of Object.values(missing).flat()) {
          if (isApiScope(scope)) {
            scopes.add(scope);
          }
        }
      }
      return sendHtml(
        reply,
        200,
        consentPage({
          uid: interaction.uid,
          clientName: name,
          scopes: [...scopes],
          redirectHost: thirdPartyRedirectHost(interaction.params),
          recentPasskeys: await recentPasskeys(),
        }),
      );
    },
  );

  app.post<{ Params: UidParams; Body: LoginBody }>(
    '/interaction/:uid/login',
    { schema: { params: UID_PARAMS, body: LOGIN_BODY } },
    (request, reply) =>
      signIns.run(async () => {
        const interaction = await loginInteraction(request, reply);
        if (interaction === undefined) {
          return sendHtml(reply, 400, errorPage(EXPIRED));
        }

        const clientId = clientIdOf(interaction.params);
        const now = clock();
        // Checked before the password, so a locked-out guess learns nothing about whether it was right.
        const lockedUntil = await throttle.passwordLockedUntil({ ip: request.ip, now });
        if (lockedUntil !== undefined) {
          const seconds = secondsUntil(lockedUntil, now);
          request.log.warn({ ip: request.ip }, 'password sign-in throttled');
          reply.header('Retry-After', String(seconds));
          return sendHtml(
            reply,
            429,
            loginPage({
              uid: interaction.uid,
              clientName: await clientName(clientId),
              error: tooManyAttempts(seconds),
            }),
          );
        }

        const result = await verifyLogin(db, totpKey, {
          password: request.body.password,
          code: request.body.code,
          now,
        });

        if (result.outcome === LoginOutcome.Failed) {
          await audit({
            type: AuditEventType.LoginFailed,
            userId: result.userId,
            clientId,
            ...originOf(request),
            details: { method: LoginMethod.Password, failedFactor: result.failedFactor },
          });
          return sendHtml(
            reply,
            401,
            loginPage({
              uid: interaction.uid,
              clientName: await clientName(clientId),
              error: LOGIN_FAILED,
              recentPasskeys: await recentPasskeys(),
            }),
          );
        }

        await audit({
          type: AuditEventType.LoginSucceeded,
          userId: result.userId,
          clientId,
          ...originOf(request),
          details: { method: LoginMethod.Password, secondFactor: result.secondFactor },
        });
        if (result.secondFactor === SecondFactor.RecoveryCode) {
          await audit({
            type: AuditEventType.RecoveryCodeUsed,
            userId: result.userId,
            clientId,
            ...originOf(request),
          });
        }

        // Until there's a passkey, each password sign-in offers to add one. The challenge stored
        // here also stands for the password sign-in, so register and skip can finish it.
        if ((await passkeys.count(result.userId)) === 0) {
          const options = await passkeys.startRegistration(
            { interactionUid: interaction.uid, now: clock() },
            result.userId,
          );
          return sendHtml(reply, 200, passkeyEnrolmentPage({ uid: interaction.uid, options }));
        }

        return finish(request, reply, { login: { accountId: result.userId } });
      }),
  );

  app.post<{ Params: UidParams; Body: RegisterBody }>(
    '/interaction/:uid/passkey/register',
    { schema: { params: UID_PARAMS, body: REGISTER_BODY } },
    async (request, reply) => {
      const interaction = await loginInteraction(request, reply);
      if (interaction === undefined) {
        return sendError(reply, 400, EXPIRED);
      }

      const trimmed = (request.body.name ?? '').trim();
      const name = trimmed === '' ? DEFAULT_PASSKEY_NAME : trimmed;
      const result = await passkeys.finishRegistration({
        interactionUid: interaction.uid,
        now: clock(),
        response: withExtensionResults<RegistrationResponseJSON>(request.body.credential),
        name,
      });
      if (result.outcome === PasskeyOutcome.Expired) {
        return sendError(reply, 400, EXPIRED);
      }
      if (result.outcome === PasskeyOutcome.Failed) {
        await audit({
          type: AuditEventType.PasskeyRegistrationFailed,
          userId: result.userId,
          clientId: clientIdOf(interaction.params),
          ...originOf(request),
          details: { reason: result.reason },
        });
        // The challenge is spent, so offer the page again with a fresh one.
        await passkeys.startRegistration(
          { interactionUid: interaction.uid, now: clock() },
          result.userId,
        );
        return sendError(reply, 400, PASSKEY_NOT_ADDED);
      }

      await audit({
        type: AuditEventType.PasskeyRegistered,
        userId: result.userId,
        clientId: clientIdOf(interaction.params),
        ...originOf(request),
        details: { passkeyId: result.passkeyId, name, ...result.authenticator },
      });
      const redirectTo = await resultUrl(request, reply, {
        login: { accountId: result.userId },
      });
      return { redirectTo };
    },
  );

  app.post<{ Params: UidParams }>(
    '/interaction/:uid/passkey/skip',
    { schema: { params: UID_PARAMS } },
    async (request, reply) => {
      const interaction = await loginInteraction(request, reply);
      const userId =
        interaction === undefined
          ? undefined
          : await passkeys.skipRegistration({ interactionUid: interaction.uid, now: clock() });
      if (userId === undefined) {
        return sendHtml(reply, 400, errorPage(EXPIRED));
      }
      return finish(request, reply, { login: { accountId: userId } });
    },
  );

  app.post<{ Params: UidParams }>(
    '/interaction/:uid/passkey/options',
    { schema: { params: UID_PARAMS } },
    async (request, reply) => {
      const interaction = await loginInteraction(request, reply);
      if (interaction === undefined) {
        return sendError(reply, 400, EXPIRED);
      }
      return passkeys.startAuthentication({ interactionUid: interaction.uid, now: clock() });
    },
  );

  app.post<{ Params: UidParams; Body: AuthenticationBody }>(
    '/interaction/:uid/passkey/verify',
    { schema: { params: UID_PARAMS, body: AUTHENTICATION_BODY } },
    (request, reply) =>
      signIns.run(async () => {
        const interaction = await loginInteraction(request, reply);
        if (interaction === undefined) {
          return sendError(reply, 400, EXPIRED);
        }

        const clientId = clientIdOf(interaction.params);
        const now = clock();
        const lockedUntil = await throttle.passkeyLockedUntil({ ip: request.ip, now });
        if (lockedUntil !== undefined) {
          const seconds = secondsUntil(lockedUntil, now);
          request.log.warn({ ip: request.ip }, 'passkey sign-in throttled');
          reply.header('Retry-After', String(seconds));
          return sendError(reply, 429, tooManyAttempts(seconds));
        }

        const result = await passkeys.finishAuthentication({
          interactionUid: interaction.uid,
          now,
          response: withExtensionResults<AuthenticationResponseJSON>(request.body),
        });
        if (result.outcome === PasskeyOutcome.Expired) {
          await audit({
            type: AuditEventType.LoginFailed,
            userId: null,
            clientId,
            ...originOf(request),
            details: { method: LoginMethod.Passkey, reason: 'Challenge missing or expired' },
          });
          return sendError(reply, 400, EXPIRED);
        }
        if (result.outcome === PasskeyOutcome.Failed) {
          await audit({
            type: AuditEventType.LoginFailed,
            userId: result.userId,
            clientId,
            ...originOf(request),
            details: { method: LoginMethod.Passkey, reason: result.reason },
          });
          return sendError(reply, 401, PASSKEY_FAILED);
        }

        await audit({
          type: AuditEventType.LoginSucceeded,
          userId: result.userId,
          clientId,
          ...originOf(request),
          details: { method: LoginMethod.Passkey, passkeyId: result.passkeyId },
        });
        const redirectTo = await resultUrl(request, reply, {
          login: { accountId: result.userId },
        });
        return { redirectTo };
      }),
  );

  app.post<{ Params: UidParams }>(
    '/interaction/:uid/confirm',
    { schema: { params: UID_PARAMS } },
    async (request, reply) => {
      const interaction = await details(request, reply);
      const accountId = interaction?.session?.accountId;
      if (interaction?.prompt.name !== 'consent' || accountId === undefined) {
        return sendHtml(reply, 400, errorPage(EXPIRED));
      }

      const clientId = String(interaction.params.client_id);
      const grant =
        (interaction.grantId === undefined
          ? undefined
          : await provider.Grant.find(interaction.grantId)) ??
        new provider.Grant({ accountId, clientId });

      const { missingOIDCScope, missingResourceScopes } = interaction.prompt.details;
      if (isStringArray(missingOIDCScope)) {
        grant.addOIDCScope(missingOIDCScope.join(' '));
      }
      if (isScopeMap(missingResourceScopes)) {
        for (const [indicator, scopes] of Object.entries(missingResourceScopes)) {
          grant.addResourceScope(indicator, scopes.join(' '));
        }
      }
      const grantId = await grant.save();
      if (!isFirstParty(clientId)) {
        await keepClient(db, clientId);
      }

      await audit({
        type: AuditEventType.GrantCreated,
        userId: accountId,
        clientId,
        ...originOf(request),
        details: {
          grantId,
          resourceScopes: isScopeMap(missingResourceScopes) ? missingResourceScopes : {},
        },
      });

      return finish(request, reply, { consent: { grantId } });
    },
  );

  app.post<{ Params: UidParams }>(
    '/interaction/:uid/abort',
    { schema: { params: UID_PARAMS } },
    async (request, reply) => {
      const interaction = await details(request, reply);
      if (interaction === undefined) {
        return sendHtml(reply, 400, errorPage(EXPIRED));
      }
      return finish(request, reply, {
        error: 'access_denied',
        error_description: 'The sign-in was cancelled',
      });
    },
  );
};
