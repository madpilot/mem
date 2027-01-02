import { faker } from '@faker-js/faker';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { components } from '../src/api/generated/schema.js';
import { DEFAULT_RATE_LIMITS } from '../src/app.js';
import { StreamCloseCode } from '../src/sync/stream.js';
import { ApiClient } from './support/api.js';
import { issueTokens, signInToWeb } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { ORIGIN, startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type StreamMessage = components['schemas']['StreamMessage'];
type ChangeBatch = components['schemas']['ChangeBatch'];
type Task = components['schemas']['Task'];

const PING_INTERVAL_MS = 200;
const MAX_SOCKETS = 2;

const isStreamMessage = (value: unknown): value is StreamMessage =>
  typeof value === 'object' &&
  value !== null &&
  'type' in value &&
  value.type === 'changed' &&
  'seq' in value &&
  typeof value.seq === 'string';

/** The close code and reason a socket ended with. */
type Closed = {
  code: number;
  reason: string;
};

/** A stream connection that records every message it gets. */
class StreamClient {
  readonly messages: Array<StreamMessage> = [];
  readonly closed: Promise<Closed>;
  private waiting: Array<() => void> = [];

  constructor(readonly socket: WebSocket) {
    socket.on('message', (data: Buffer) => {
      const message: unknown = JSON.parse(data.toString());
      if (!isStreamMessage(message)) {
        throw new Error(`Unexpected stream message: ${data.toString()}`);
      }
      this.messages.push(message);
      for (const resolve of this.waiting) {
        resolve();
      }
      this.waiting = [];
    });
    this.closed = new Promise((resolve) => {
      socket.on('close', (code, reason) => {
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  /** Waits until a message reports `seq` or later, and returns that message's seq. */
  async seenAtLeast(seq: bigint): Promise<bigint> {
    for (;;) {
      const found = this.messages.find((message) => BigInt(message.seq) >= seq);
      if (found !== undefined) {
        return BigInt(found.seq);
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }
}

/** Why an upgrade was refused. */
type Refusal = {
  status: number;
};

/** Starts listening, if it isn't already, and returns the server's stream URL. */
const listen = async (target: TestServer): Promise<string> => {
  if (!target.app.server.listening) {
    await target.app.listen({ host: '127.0.0.1', port: 0 });
  }
  const address = target.app.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The server is not listening on a TCP port.');
  }
  return `ws://127.0.0.1:${String(address.port)}/v1/changes/stream`;
};

let database: TestDatabase;
let server: TestServer;
let url: string;
let api: ApiClient;
let accessToken: string;
const open: Array<WebSocket> = [];

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database, DEFAULT_RATE_LIMITS, {
    pingIntervalMs: PING_INTERVAL_MS,
    maxSocketsPerGrant: MAX_SOCKETS,
  });
  url = await listen(server);
});

beforeEach(async () => {
  accessToken = (await issueTokens(server, 'tasks:read tasks:write')).accessToken;
  api = new ApiClient(server.app, accessToken);
});

afterEach(() => {
  for (const socket of open.splice(0)) {
    socket.on('error', () => undefined);
    socket.terminate();
  }
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

/** Upgrade headers: the bearer token, if any, and anything else, such as a session cookie. */
const upgradeHeaders = (
  token: string | null,
  extra: Record<string, string>,
): Record<string, string> => ({
  ...(token === null ? {} : { authorization: `Bearer ${token}` }),
  ...extra,
});

const connect = async (
  token: string | null = accessToken,
  extra: Record<string, string> = {},
): Promise<StreamClient> => {
  const socket = new WebSocket(url, { headers: upgradeHeaders(token, extra) });
  open.push(socket);
  const client = new StreamClient(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve();
    });
    socket.once('error', reject);
  });
  return client;
};

const refusal = (token: string | null, extra: Record<string, string> = {}): Promise<Refusal> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: upgradeHeaders(token, extra) });
    socket.on('error', () => undefined);
    socket.once('unexpected-response', (_request, response) => {
      resolve({ status: response.statusCode ?? 0 });
      socket.terminate();
    });
    socket.once('open', () => {
      reject(new Error('The upgrade was accepted.'));
      socket.terminate();
    });
  });

const latestSeq = async (): Promise<bigint> => {
  let cursor = '0';
  let hasMore = true;
  while (hasMore) {
    const batch = (
      await api.call('pullChanges', { method: 'GET', url: `/v1/changes?since=${cursor}&limit=500` })
    ).json<ChangeBatch>();
    cursor = batch.cursor;
    hasMore = batch.hasMore;
  }
  return BigInt(cursor);
};

const createTask = () =>
  api.call('createTask', {
    method: 'POST',
    url: '/v1/tasks',
    body: { title: faker.lorem.words(3) },
  });

describe('a connected client', () => {
  let client: StreamClient;

  beforeEach(async () => {
    await createTask();
    client = await connect();
  });

  it('gets the current seq straight away', async () => {
    const latest = await latestSeq();

    expect(await client.seenAtLeast(latest)).toBe(latest);
  });

  it('gets the new seq after a write commits', async () => {
    await createTask();
    const latest = await latestSeq();

    expect(await client.seenAtLeast(latest)).toBe(latest);
  });

  describe('when a task is edited', () => {
    let task: Task;
    let before: bigint;

    beforeEach(async () => {
      task = (await createTask()).json<Task>();
      before = await latestSeq();
    });

    it('gets the seq of the edit', async () => {
      await api.call('updateTask', {
        method: 'PATCH',
        url: `/v1/tasks/${task.id}`,
        body: { title: faker.lorem.words(3) },
      });
      const latest = await latestSeq();

      expect(latest).toBeGreaterThan(before);
      expect(await client.seenAtLeast(latest)).toBe(latest);
    });
  });

  describe('when a task is deleted', () => {
    let task: Task;
    let before: bigint;

    beforeEach(async () => {
      task = (await createTask()).json<Task>();
      before = await latestSeq();
    });

    // A delete only sets deleted_at, so it's an update the trigger announces. A real DELETE
    // wouldn't be.
    it('gets the seq of the delete', async () => {
      await api.call('deleteTask', { method: 'DELETE', url: `/v1/tasks/${task.id}` });
      const latest = await latestSeq();

      expect(latest).toBeGreaterThan(before);
      expect(await client.seenAtLeast(latest)).toBe(latest);
    });
  });

  it('is closed on the next ping once its grant is revoked', async () => {
    const token = await server.provider.AccessToken.find(accessToken);
    const grant = await server.provider.Grant.find(token?.grantId ?? '');
    await grant?.destroy();

    expect((await client.closed).code).toBe(StreamCloseCode.Revoked);
  });
});

describe('a token about to expire', () => {
  beforeEach(async () => {
    const exp = Math.floor(Date.now() / 1000) + 1;
    await sql`
      UPDATE oidc_payloads SET payload = jsonb_set(payload, '{exp}', to_jsonb(${exp}::bigint))
      WHERE id = ${accessToken}
    `.execute(database.migrator);
  });

  it('closes the socket when the token expires', async () => {
    const client = await connect();

    expect((await client.closed).code).toBe(StreamCloseCode.Expired);
  });
});

describe('a grant with every socket in use', () => {
  beforeEach(async () => {
    for (let count = 0; count < MAX_SOCKETS; count += 1) {
      await connect();
    }
  });

  it('closes the next socket', async () => {
    const client = await connect();

    expect((await client.closed).code).toBe(StreamCloseCode.TooManySockets);
  });

  it('accepts another once one closes', async () => {
    const first = open[0];
    first?.close();
    await new Promise((resolve) => first?.once('close', resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const client = await connect();
    await client.seenAtLeast(0n);

    expect(client.socket.readyState).toBe(WebSocket.OPEN);
  });
});

describe('a refused upgrade', () => {
  it('answers 401 with no token', async () => {
    expect(await refusal(null)).toEqual({ status: 401 });
  });

  it('answers 401 with an unknown token', async () => {
    expect(await refusal('not-a-token')).toEqual({ status: 401 });
  });

  it('answers 403 without tasks:read', async () => {
    const { accessToken: writeOnly } = await issueTokens(server, 'tasks:write');

    expect(await refusal(writeOnly)).toEqual({ status: 403 });
  });
});

describe('the web app’s session', () => {
  let cookie: string;

  beforeEach(async () => {
    cookie = (await signInToWeb(server)).browser.jar.header();
  });

  it('opens the stream from the app’s own origin', async () => {
    const client = await connect(null, { cookie, origin: ORIGIN });

    expect(await client.seenAtLeast(0n)).toBeGreaterThanOrEqual(0n);
  });

  it('refuses an upgrade from another site', async () => {
    const refused = await refusal(null, { cookie, origin: 'https://evil.example' });

    expect(refused.status).toBe(403);
  });

  it('refuses an upgrade that doesn’t say where it came from', async () => {
    const refused = await refusal(null, { cookie });

    expect(refused.status).toBe(403);
  });
});

describe('a plain GET', () => {
  it('answers 426', async () => {
    const response = await api.call('streamChanges', { method: 'GET', url: '/v1/changes/stream' });

    expect(response.statusCode).toBe(426);
  });
});
