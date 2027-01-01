import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// Lockouts count recent sign-in failures per client network, so they need an index by network.
// IPv6 counts by /64, since one client can hold a whole /64, and IPv4-mapped addresses count as
// the IPv4 address. This must match clientNetwork in src/auth/network.ts.
export const auditClientNetwork: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE FUNCTION client_network(address inet) RETURNS inet
        LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
        RETURN CASE
          WHEN address <<= '::ffff:0:0/96'::inet
            THEN '0.0.0.0'::inet + (address - '::ffff:0.0.0.0'::inet)
          WHEN family(address) = 6 THEN network(set_masklen(address, 64))
          ELSE address
        END
    `.execute(db);
    await sql`
      CREATE INDEX audit_events_client_network
        ON audit_events (type, client_network(ip), created_at)
    `.execute(db);
  },
};
