import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type Provider from 'oidc-provider';
import type { Database } from '../db/schema.js';
import { keepClient } from './adapter.js';
import { AuditEventType, recordAuditEvent } from './audit.js';
import type { RequestOrigin } from './audit.js';
import { LoginOutcome, SecondFactor, verifyLogin } from './login.js';
import { isFirstParty } from './provider.js';
import { isApiScope } from './scopes.js';
import type { Scope } from './scopes.js';
import { consentPage, errorPage, loginPage } from './views.js';

/** Returns the current time. Tests replace it to step through TOTP windows. */
export type Clock = () => Date;

export type InteractionDependencies = {
  db: Kysely<Database>;
  provider: Provider;
  totpKey: Buffer;
  clock: Clock;
  /** The server's public origin. Form posts from anywhere else are refused. */
  origin: string;
};

type UidParams = { uid: string };
type LoginBody = { password: string; code: string };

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

const EXPIRED = 'This sign-in has expired. Start again from your app.';
const LOGIN_FAILED = 'The password or code is incorrect.';

const originOf = (request: FastifyRequest): RequestOrigin => ({
  ip: request.ip,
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

/**
 * The sign-in and consent pages oidc-provider sends people to. Each step finishes by handing a
 * result back to oidc-provider, which redirects to the next step or back to the client.
 */
export const registerInteractions = (app: FastifyInstance, deps: InteractionDependencies) => {
  const { db, provider, totpKey, clock, origin } = deps;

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

  const finish = async (
    request: FastifyRequest,
    reply: FastifyReply,
    result: Parameters<Provider['interactionResult']>[2],
  ) => {
    // Merged so a consent result keeps the login from earlier in the same authorization, which the
    // check for apps that registered themselves looks for.
    const redirectTo = await provider.interactionResult(request.raw, reply.raw, result, {
      mergeWithLastSubmission: true,
    });
    return reply.redirect(redirectTo, 303);
  };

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
        return sendHtml(reply, 200, loginPage({ uid: interaction.uid, clientName: name }));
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
        }),
      );
    },
  );

  app.post<{ Params: UidParams; Body: LoginBody }>(
    '/interaction/:uid/login',
    { schema: { params: UID_PARAMS, body: LOGIN_BODY } },
    async (request, reply) => {
      const interaction = await details(request, reply);
      if (interaction?.prompt.name !== 'login') {
        return sendHtml(reply, 400, errorPage(EXPIRED));
      }

      const clientId =
        typeof interaction.params.client_id === 'string' ? interaction.params.client_id : null;
      const result = await verifyLogin(db, totpKey, {
        password: request.body.password,
        code: request.body.code,
        now: clock(),
      });

      if (result.outcome === LoginOutcome.Failed) {
        await recordAuditEvent(db, {
          type: AuditEventType.LoginFailed,
          userId: result.userId,
          clientId,
          ...originOf(request),
        });
        return sendHtml(
          reply,
          401,
          loginPage({
            uid: interaction.uid,
            clientName: await clientName(clientId),
            error: LOGIN_FAILED,
          }),
        );
      }

      await recordAuditEvent(db, {
        type: AuditEventType.LoginSucceeded,
        userId: result.userId,
        clientId,
        ...originOf(request),
        details: { secondFactor: result.secondFactor },
      });
      if (result.secondFactor === SecondFactor.RecoveryCode) {
        await recordAuditEvent(db, {
          type: AuditEventType.RecoveryCodeUsed,
          userId: result.userId,
          clientId,
          ...originOf(request),
        });
      }

      return finish(request, reply, { login: { accountId: result.userId } });
    },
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

      await recordAuditEvent(db, {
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
