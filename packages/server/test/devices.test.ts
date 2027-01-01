import { faker } from '@faker-js/faker';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../src/api/generated/schema.js';
import { ApnsEnvironment, DevicePlatform } from '../src/db/schema.js';
import type { ApnsResult, ApnsTransport } from '../src/push/apns.js';
import { SyncPusher } from '../src/push/pusher.js';
import { ApiClient } from './support/api.js';
import { issueTokens } from './support/oauth.js';
import { startDatabase } from './support/postgres.js';
import type { TestDatabase } from './support/postgres.js';
import { startServer } from './support/server.js';
import type { TestServer } from './support/server.js';

type Device = components['schemas']['Device'];

let database: TestDatabase;
let server: TestServer;
let api: ApiClient;

beforeAll(async () => {
  database = await startDatabase();
  server = await startServer(database);
  api = new ApiClient(server.app, (await issueTokens(server, 'tasks:read')).accessToken);
});

afterAll(async () => {
  await server.app.close();
  await database.stop();
});

beforeEach(async () => {
  await database.migrator.deleteFrom('pushDevices').execute();
});

const apnsToken = (): string =>
  faker.string.hexadecimal({ length: 64, casing: 'lower', prefix: '' });

const register = (client: ApiClient, body: Record<string, unknown>) =>
  client.call('registerDevice', { method: 'POST', url: '/v1/devices', body });

const registerDevice = async (token = apnsToken(), client = api): Promise<Device> =>
  (
    await register(client, { platform: 'ios', apnsToken: token, apnsEnvironment: 'sandbox' })
  ).json<Device>();

const storedDevices = () => database.migrator.selectFrom('pushDevices').selectAll().execute();

describe('registering a device', () => {
  it('stores the token against the grant that registered it', async () => {
    const token = apnsToken();

    const response = await register(api, {
      platform: 'ios',
      apnsToken: token,
      apnsEnvironment: 'production',
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ platform: 'ios', apnsEnvironment: 'production' });
    const [stored] = await storedDevices();
    expect(stored).toMatchObject({ apnsToken: token, userId: server.ownerId });
    expect(stored?.grantId).toEqual(expect.any(String));
  });

  it('refuses a token that is not hex', async () => {
    const response = await register(api, {
      platform: 'ios',
      apnsToken: 'not-a-token',
      apnsEnvironment: 'sandbox',
    });

    expect(response.statusCode).toBe(400);
  });

  describe('when the token is already registered', () => {
    it('keeps one device and moves it to the grant that registered it last', async () => {
      const token = apnsToken();
      const first = await registerDevice(token);
      const [before] = await storedDevices();
      const other = new ApiClient(
        server.app,
        (await issueTokens(server, 'tasks:read')).accessToken,
      );

      const second = await registerDevice(token, other);

      expect(second.id).toBe(first.id);
      const devices = await storedDevices();
      expect(devices).toHaveLength(1);
      expect(devices[0]?.grantId).not.toBe(before?.grantId);
    });
  });
});

describe('unregistering a device', () => {
  it('removes it', async () => {
    const device = await registerDevice();

    const response = await api.call('unregisterDevice', {
      method: 'DELETE',
      url: `/v1/devices/${device.id}`,
    });

    expect(response.statusCode).toBe(204);
    expect(await storedDevices()).toHaveLength(0);
  });

  it('answers 404 for a device that does not exist', async () => {
    const response = await api.call('unregisterDevice', {
      method: 'DELETE',
      url: `/v1/devices/${faker.string.uuid()}`,
    });

    expect(response.statusCode).toBe(404);
  });
});

/** Answers each token from a table, and records what it was sent. */
class FakeApnsTransport implements ApnsTransport {
  readonly sent: Array<string> = [];
  readonly platforms = new Map<string, DevicePlatform>();
  private readonly waiting: Array<() => void> = [];
  held = false;

  constructor(private readonly answers: Map<string, ApnsResult> = new Map()) {}

  async sendBackground(
    _environment: ApnsEnvironment,
    platform: DevicePlatform,
    token: string,
  ): Promise<ApnsResult> {
    this.sent.push(token);
    this.platforms.set(token, platform);
    if (this.held) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    return this.answers.get(token) ?? { status: 200, reason: undefined };
  }

  release(): void {
    this.held = false;
    for (const resolve of this.waiting.splice(0)) {
      resolve();
    }
  }

  closed = false;

  close(): void {
    this.closed = true;
  }
}

describe('the sync pusher', () => {
  let transport: FakeApnsTransport;
  let errors: Array<string>;
  const pusher = () =>
    new SyncPusher(database.app, transport, server.clock.now, (_error, message) => {
      errors.push(message);
    });

  beforeEach(() => {
    transport = new FakeApnsTransport();
    errors = [];
  });

  it("pushes to each of the user's devices", async () => {
    const tokens = [apnsToken(), apnsToken()];
    for (const token of tokens) {
      await registerDevice(token);
    }

    await pusher().notify(server.ownerId);

    expect(transport.sent.toSorted()).toEqual(tokens.toSorted());
  });

  it('pushes to a Watch as a Watch', async () => {
    const token = apnsToken();
    await register(api, { platform: 'watchos', apnsToken: token, apnsEnvironment: 'sandbox' });

    await pusher().notify(server.ownerId);

    expect(transport.platforms.get(token)).toBe(DevicePlatform.Watchos);
  });

  it('forgets a device APNs says is gone', async () => {
    const [gone, bad, kept] = [apnsToken(), apnsToken(), apnsToken()];
    for (const token of [gone, bad, kept]) {
      await registerDevice(token);
    }
    transport = new FakeApnsTransport(
      new Map([
        [gone, { status: 410, reason: 'Unregistered' }],
        [bad, { status: 400, reason: 'BadDeviceToken' }],
      ]),
    );

    await pusher().notify(server.ownerId);

    expect((await storedDevices()).map((device) => device.apnsToken)).toEqual([kept]);
  });

  it('keeps a device after a transient refusal, and reports it', async () => {
    const token = apnsToken();
    await registerDevice(token);
    transport = new FakeApnsTransport(
      new Map([[token, { status: 429, reason: 'TooManyRequests' }]]),
    );

    await pusher().notify(server.ownerId);

    expect(await storedDevices()).toHaveLength(1);
    expect(errors).toEqual(['silent push refused']);
  });

  it('forgets, without pushing, a device whose grant no longer exists', async () => {
    const token = apnsToken();
    await database.migrator
      .insertInto('pushDevices')
      .values({
        userId: server.ownerId,
        grantId: 'revoked-grant',
        platform: DevicePlatform.Ios,
        apnsToken: token,
        apnsEnvironment: ApnsEnvironment.Sandbox,
      })
      .execute();

    await pusher().notify(server.ownerId);

    expect(transport.sent).toEqual([]);
    expect(await storedDevices()).toHaveLength(0);
  });

  it('sends one more round, not one per change, for changes made while pushing', async () => {
    await registerDevice();
    transport.held = true;
    const subject = pusher();

    const first = subject.notify(server.ownerId);
    await vi.waitFor(() => {
      expect(transport.sent).toHaveLength(1);
    });
    const followUps = [subject.notify(server.ownerId), subject.notify(server.ownerId)];
    transport.release();
    await Promise.all([first, ...followUps]);

    expect(transport.sent).toHaveLength(2);
  });
});
