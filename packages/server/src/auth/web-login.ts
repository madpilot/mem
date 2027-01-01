import type { FastifyInstance } from 'fastify';
import { errorPage } from './views.js';
import {
  LOGIN_COOKIE,
  readCookie,
  SESSION_COOKIE,
  SESSION_IDLE_SECONDS,
  WEB_CALLBACK_PATH,
} from './web-session.js';
import type { WebSessions } from './web-session.js';

export const WEB_LOGIN_PATH = '/auth/web/login';
export const WEB_LOGOUT_PATH = '/auth/web/logout';

const LOGIN_COOKIE_SECONDS = 10 * 60;

type LoginQuery = { returnTo?: string };
type CallbackQuery = { code?: string; state?: string };

const LOGIN_QUERY = {
  type: 'object',
  properties: { returnTo: { type: 'string', maxLength: 2048 } },
} as const;

const CALLBACK_QUERY = {
  type: 'object',
  properties: {
    code: { type: 'string', maxLength: 512 },
    state: { type: 'string', maxLength: 128 },
  },
} as const;

/**
 * `__Host-` cookies must be `Secure`, on `/`, with no domain, so a subdomain can't set or read
 * them. Browsers accept `Secure` on `http://localhost`, which development uses.
 */
const cookie = (name: string, value: string, sameSite: string, maxAge: number): string =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${String(maxAge)}`;

/** The web app's sign-in and sign-out, run by the server on the browser's behalf. */
export const registerWebLogin = (
  app: FastifyInstance,
  sessions: WebSessions,
  origin: string,
): void => {
  app.get<{ Querystring: LoginQuery }>(
    WEB_LOGIN_PATH,
    { schema: { querystring: LOGIN_QUERY } },
    (request, reply) => {
      const login = sessions.start(request.query.returnTo);
      // Lax, not Strict: the browser comes back through a chain of redirects, and Lax still
      // keeps the cookie off cross-site posts.
      return reply
        .header('Set-Cookie', cookie(LOGIN_COOKIE, login.loginCookie, 'Lax', LOGIN_COOKIE_SECONDS))
        .header('Cache-Control', 'no-store')
        .redirect(login.authorizeUrl, 303);
    },
  );

  app.get<{ Querystring: CallbackQuery }>(
    WEB_CALLBACK_PATH,
    { schema: { querystring: CALLBACK_QUERY } },
    async (request, reply) => {
      const finished = await sessions.finish(
        readCookie(request.headers.cookie, LOGIN_COOKIE),
        request.query.code,
        request.query.state,
        { ip: request.ip, userAgent: request.headers['user-agent'] },
      );
      const clearLogin = cookie(LOGIN_COOKIE, '', 'Lax', 0);
      if (finished === undefined) {
        return reply
          .code(400)
          .header('Set-Cookie', clearLogin)
          .type('text/html; charset=utf-8')
          .send(errorPage('That sign-in didn’t finish. Go back to mem and sign in again.'));
      }
      return reply
        .header('Set-Cookie', [
          clearLogin,
          cookie(SESSION_COOKIE, finished.sessionId, 'Strict', SESSION_IDLE_SECONDS),
        ])
        .header('Cache-Control', 'no-store')
        .redirect(finished.returnTo, 303);
    },
  );

  app.post(WEB_LOGOUT_PATH, async (request, reply) => {
    if (request.headers.origin !== origin) {
      return reply.code(403).send({ error: 'Sign out from the web app.' });
    }
    const sessionId = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (sessionId !== undefined) {
      await sessions.end(sessionId);
    }
    return reply
      .code(204)
      .header('Set-Cookie', cookie(SESSION_COOKIE, '', 'Strict', 0))
      .send();
  });
};
