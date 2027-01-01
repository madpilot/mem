import pg from 'pg';

/** Called with the newest seq of a user's committed writes. */
export type ChangeHandler = (seq: bigint) => void;

/** Called with the user and the newest seq of their committed writes. */
export type AnyChangeHandler = (userId: string, seq: bigint) => void;

/** Reports a connection failure. The listener has already scheduled a retry. */
export type ListenerErrorHandler = (error: unknown, message: string) => void;

/** Tells subscribers when a user's synced rows change. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a class implements it
export interface ChangeFeed {
  /** Returns a function that ends the subscription. */
  subscribe(userId: string, handler: ChangeHandler): () => void;
  /** Hears every user's changes. Returns a function that ends the subscription. */
  subscribeAll(handler: AnyChangeHandler): () => void;
}

const CHANNEL = 'changes';
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

const parsePayload = (payload: string | undefined): [string, bigint] | undefined => {
  const [userId, seq] = (payload ?? '').split(':');
  if (userId === undefined || seq === undefined || !/^\d+$/.test(seq)) {
    return undefined;
  }
  return [userId, BigInt(seq)];
};

/**
 * Holds one `LISTEN changes` connection and fans its notifications out to subscribers in this
 * process. A batch of writes sends one notification per row, so each user's notifications are
 * coalesced to the highest seq before handlers run.
 */
export class PostgresChangeListener implements ChangeFeed {
  private readonly handlers = new Map<string, Set<ChangeHandler>>();
  private readonly everyone = new Set<AnyChangeHandler>();
  private readonly pending = new Map<string, bigint>();
  private flushScheduled = false;
  private client: pg.Client | undefined;
  private retry: NodeJS.Timeout | undefined;
  private retryMs = MIN_RETRY_MS;
  private stopped = false;

  constructor(
    private readonly config: pg.ClientConfig,
    private readonly onError: ListenerErrorHandler,
  ) {}

  /** Connects and listens. If Postgres can't be reached, it keeps retrying in the background. */
  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retry);
    const client = this.client;
    this.client = undefined;
    await client?.end();
  }

  subscribe(userId: string, handler: ChangeHandler): () => void {
    const handlers = this.handlers.get(userId) ?? new Set<ChangeHandler>();
    handlers.add(handler);
    this.handlers.set(userId, handlers);
    return () => {
      handlers.delete(handler);
      if (handlers.size === 0) {
        this.handlers.delete(userId);
      }
    };
  }

  subscribeAll(handler: AnyChangeHandler): () => void {
    this.everyone.add(handler);
    return () => {
      this.everyone.delete(handler);
    };
  }

  private async connect(): Promise<void> {
    const client = new pg.Client(this.config);
    client.on('notification', (message) => {
      this.received(message.payload);
    });
    client.on('error', (error) => {
      this.onError(error, 'change listener connection failed');
      this.reconnect(client);
    });
    client.on('end', () => {
      this.reconnect(client);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      this.client = client;
      this.retryMs = MIN_RETRY_MS;
    } catch (error) {
      this.onError(error, 'change listener could not connect');
      this.reconnect(client);
    }
  }

  // Notifications sent while the connection is down are lost. Stream sockets re-read the current
  // seq on every ping, so a client hears about a missed write within one ping interval.
  private reconnect(client: pg.Client): void {
    if (this.stopped || this.retry !== undefined) {
      return;
    }
    if (this.client === client) {
      this.client = undefined;
    }
    client.removeAllListeners();
    client.on('error', () => undefined);
    void client.end().catch(() => undefined);
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.connect();
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }

  private received(payload: string | undefined): void {
    const parsed = parsePayload(payload);
    if (parsed === undefined) {
      return;
    }
    const [userId, seq] = parsed;
    if (!this.handlers.has(userId) && this.everyone.size === 0) {
      return;
    }
    const pending = this.pending.get(userId);
    if (pending === undefined || seq > pending) {
      this.pending.set(userId, seq);
    }
    if (!this.flushScheduled) {
      this.flushScheduled = true;
      setImmediate(() => {
        this.flush();
      });
    }
  }

  private flush(): void {
    this.flushScheduled = false;
    const pending = [...this.pending];
    this.pending.clear();
    for (const [userId, seq] of pending) {
      for (const handler of this.handlers.get(userId) ?? []) {
        handler(seq);
      }
      for (const handler of this.everyone) {
        handler(userId, seq);
      }
    }
  }
}
