import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Kysely, Selectable } from 'kysely';
import type Provider from 'oidc-provider';
import { AuditEventType, recordAuditEvent } from '../auth/audit.js';
import { originOf } from '../auth/interactions.js';
import type { Clock } from '../auth/interactions.js';
import type { AuditEventsTable, Database } from '../db/schema.js';
import type { Authenticator } from './authenticate.js';
import type { components } from './generated/schema.js';
import { badRequest, notFound } from './problem.js';

type Schemas = components['schemas'];
type Grant = Schemas['Grant'];
type AuditEvent = Schemas['AuditEvent'];
type Passkey = Schemas['Passkey'];
type AuditRow = Selectable<AuditEventsTable>;
type IdParams = { id: string };
type AuditQuery = { cursor?: string; limit?: number };

const DEFAULT_LIMIT = 100;

/**
 * A position in the audit log, so the next page starts after it. `createdAt` is Postgres's own
 * text for the timestamp: a JavaScript `Date` keeps only milliseconds, and a cursor rounded to
 * them would skip events stamped later in the same millisecond.
 */
type AuditCursor = { createdAt: string; id: string };

const encodeCursor = (cursor: AuditCursor): string =>
  Buffer.from(JSON.stringify(cursor)).toString('base64url');

const isAuditCursor = (value: unknown): value is AuditCursor =>
  typeof value === 'object' &&
  value !== null &&
  'createdAt' in value &&
  typeof value.createdAt === 'string' &&
  'id' in value &&
  typeof value.id === 'string';

const decodeCursor = (cursor: string): AuditCursor => {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badRequest('cursor is not one this server issued.');
  }
  if (!isAuditCursor(value)) {
    throw badRequest('cursor is not one this server issued.');
  }
  return value;
};

const toAuditEvent = (row: AuditRow): AuditEvent => ({
  id: row.id,
  type: row.type,
  clientId: row.clientId,
  ip: row.ip,
  userAgent: row.userAgent,
  details: row.details,
  createdAt: row.createdAt.toISOString(),
});

const scopesOf = (resources: Record<string, string> | undefined): Array<string> =>
  [...new Set(Object.values(resources ?? {}).flatMap((scope) => scope.split(' ')))]
    .filter((scope) => scope !== '')
    .sort();

/** The account settings: which apps have access, and what has happened to the account. */
export class AccountService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly provider: Provider,
    private readonly clock: Clock,
  ) {}

  async listGrants(request: FastifyRequest) {
    const { userId } = this.auth.principalOf(request);
    const ids = await this.db
      .selectFrom('oidcPayloads')
      .select('id')
      .where('type', '=', 'Grant')
      .execute();
    // Through oidc-provider, which skips expired grants and gives them their own shape.
    const grants = (await Promise.all(ids.map(({ id }) => this.provider.Grant.find(id)))).flatMap(
      (grant) => (grant?.accountId === userId ? [grant] : []),
    );

    const lastUsed = await this.lastUsed(grants.map((grant) => grant.jti));
    const items: Array<Grant> = await Promise.all(
      grants.map(async (grant) => {
        const clientId = grant.clientId ?? '';
        const client = await this.provider.Client.find(clientId);
        const used = lastUsed.get(grant.jti);
        return {
          id: grant.jti,
          clientId,
          clientName: client?.clientName ?? null,
          scopes: scopesOf(grant.resources),
          createdAt: new Date(grant.iat * 1000).toISOString(),
          lastUsedAt: used === undefined ? null : new Date(used * 1000).toISOString(),
        };
      }),
    );
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items };
  }

  async revokeGrant(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    const grant = await this.provider.Grant.find(request.params.id);
    if (grant?.accountId !== userId) {
      throw notFound('grant');
    }
    // Its tokens, the grant itself, and the devices it registered for pushes. Its sockets notice
    // at their next ping, when the grant is no longer found.
    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('oidcPayloads')
        .where((eb) =>
          eb.or([
            eb('grantId', '=', grant.jti),
            eb.and([eb('type', '=', 'Grant'), eb('id', '=', grant.jti)]),
          ]),
        )
        .execute();
      await trx.deleteFrom('pushDevices').where('grantId', '=', grant.jti).execute();
    });
    await recordAuditEvent(this.db, {
      type: AuditEventType.GrantRevoked,
      userId,
      clientId: grant.clientId ?? null,
      ...originOf(request),
      details: { grantId: grant.jti },
      // The same clock as sign-in events, so the log's order holds wherever the clock is set.
      at: this.clock(),
    });
    return reply.code(204).send();
  }

  async listPasskeys(request: FastifyRequest) {
    const { userId } = this.auth.principalOf(request);
    const rows = await this.db
      .selectFrom('passkeys')
      .select(['id', 'name', 'createdAt', 'lastUsedAt'])
      .where('userId', '=', userId)
      .orderBy('createdAt', 'desc')
      .execute();
    const items: Array<Passkey> = rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }));
    return { items };
  }

  async listAuditEvents(request: FastifyRequest<{ Querystring: AuditQuery }>) {
    const { userId } = this.auth.principalOf(request);
    const { cursor, limit = DEFAULT_LIMIT } = request.query;
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    // Failed sign-ins by someone who never got in have no user. There's one account, so they're
    // all attempts on it, and the owner should see them.
    let query = this.db
      .selectFrom('auditEvents')
      .selectAll()
      .select(sql<string>`created_at::text`.as('exactCreatedAt'))
      .where((eb) => eb.or([eb('userId', '=', userId), eb('userId', 'is', null)]))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .limit(limit + 1);
    if (after !== undefined) {
      const createdAt = sql<Date>`${after.createdAt}::timestamptz`;
      query = query.where((eb) =>
        eb.or([
          eb('createdAt', '<', createdAt),
          eb.and([eb('createdAt', '=', createdAt), eb('id', '<', after.id)]),
        ]),
      );
    }
    const rows = await query.execute();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toAuditEvent),
      nextCursor:
        rows.length > limit && last !== undefined
          ? encodeCursor({ createdAt: last.exactCreatedAt, id: last.id })
          : null,
    };
  }

  /** When each grant last had a token issued, which a refresh does at least every 15 minutes. */
  private async lastUsed(grantIds: Array<string>): Promise<Map<string, number>> {
    if (grantIds.length === 0) {
      return new Map();
    }
    const rows = await this.db
      .selectFrom('oidcPayloads')
      .select(['grantId', sql<string>`max((payload->>'iat')::bigint)`.as('iat')])
      .where('type', 'in', ['AccessToken', 'RefreshToken'])
      .where('grantId', 'in', grantIds)
      .groupBy('grantId')
      .execute();
    return new Map(
      rows.flatMap((row) => (row.grantId === null ? [] : [[row.grantId, Number(row.iat)]])),
    );
  }
}
