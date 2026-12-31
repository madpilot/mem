import type { WebSocket } from '@fastify/websocket';
import type { FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Authenticator } from '../api/authenticate.js';
import { ApiError } from '../api/problem.js';
import type { Database } from '../db/schema.js';
import type { ChangeFeed } from './change-listener.js';
import type { Schemas } from './context.js';

export type StreamOptions = {
  /** How often the server pings, re-checks the grant and re-reads the current seq. */
  pingIntervalMs: number;
  maxSocketsPerGrant: number;
};

export const DEFAULT_STREAM_OPTIONS: StreamOptions = {
  // nginx-proxy closes a connection after 60 seconds without traffic.
  pingIntervalMs: 30_000,
  maxSocketsPerGrant: 10,
};

export const STREAM_PATH = '/v1/changes/stream';

/** Close codes from the OpenAPI document. */
export enum StreamCloseCode {
  Expired = 4001,
  Revoked = 4003,
  TooManySockets = 4029,
}

// setTimeout fires at once for delays past 2^31 - 1 ms. Access tokens live 15 minutes, so this
// only guards against a misconfigured TTL.
const MAX_TIMER_MS = 2 ** 31 - 1;

const currentSeq = async (db: Kysely<Database>, userId: string): Promise<bigint> => {
  const { rows } = await sql<{ seq: string | null }>`
    SELECT GREATEST(
      (SELECT max(seq) FROM categories WHERE user_id = ${userId}),
      (SELECT max(seq) FROM tasks WHERE user_id = ${userId}),
      (SELECT max(seq) FROM alarms WHERE user_id = ${userId}),
      (SELECT max(seq) FROM places WHERE user_id = ${userId}),
      (SELECT max(seq) FROM focus_profiles WHERE user_id = ${userId})
    ) AS seq
  `.execute(db);
  return BigInt(rows[0]?.seq ?? '0');
};

/** `GET /v1/changes/stream`: tells open clients when to pull. */
export class ChangeStream {
  private readonly openPerGrant = new Map<string, number>();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
    private readonly feed: ChangeFeed,
    private readonly options: StreamOptions,
  ) {}

  /** Answers a request to the stream that isn't a WebSocket upgrade. */
  refuseHttp(): never {
    throw new ApiError(426, 'Connect with a WebSocket upgrade.', { upgrade: 'websocket' });
  }

  /**
   * Serves an upgraded connection. Authentication and the scope check run as hooks before the
   * upgrade, so a refused client gets an HTTP error, not a socket that closes at once.
   */
  open(socket: WebSocket, request: FastifyRequest): void {
    this.serve(socket, request).catch((error: unknown) => {
      request.log.error({ err: error }, 'change stream failed');
      socket.terminate();
    });
  }

  private async serve(socket: WebSocket, request: FastifyRequest): Promise<void> {
    const principal = this.auth.principalOf(request);
    const { grantId, userId } = principal;
    const open = this.openPerGrant.get(grantId) ?? 0;
    if (open >= this.options.maxSocketsPerGrant) {
      socket.close(StreamCloseCode.TooManySockets, 'Too many open sockets for this grant.');
      return;
    }
    this.openPerGrant.set(grantId, open + 1);

    let lastSent = -1n;
    const send = (seq: bigint): void => {
      if (seq <= lastSent || socket.readyState !== socket.OPEN) {
        return;
      }
      lastSent = seq;
      const message: Schemas['StreamMessage'] = { type: 'changed', seq: seq.toString() };
      socket.send(JSON.stringify(message));
    };

    let answered = true;
    const check = async (): Promise<void> => {
      if (!answered) {
        socket.terminate();
        return;
      }
      answered = false;
      socket.ping();
      if (await this.auth.isRevoked(principal)) {
        socket.close(StreamCloseCode.Revoked, 'The grant was revoked.');
        return;
      }
      send(await currentSeq(this.db, userId));
    };

    // Subscribed before the first read, so a write committed in between still arrives.
    const unsubscribe = this.feed.subscribe(userId, send);
    const ping = setInterval(() => {
      check().catch((error: unknown) => {
        request.log.error({ err: error }, 'change stream check failed');
      });
    }, this.options.pingIntervalMs);
    const expiry = setTimeout(
      () => {
        socket.close(StreamCloseCode.Expired, 'The access token expired.');
      },
      Math.min(Math.max(principal.expiresInSeconds, 0) * 1000, MAX_TIMER_MS),
    );
    socket.on('pong', () => {
      answered = true;
    });
    socket.on('close', () => {
      clearInterval(ping);
      clearTimeout(expiry);
      unsubscribe();
      const remaining = (this.openPerGrant.get(grantId) ?? 1) - 1;
      if (remaining === 0) {
        this.openPerGrant.delete(grantId);
      } else {
        this.openPerGrant.set(grantId, remaining);
      }
    });

    send(await currentSeq(this.db, userId));
  }
}
