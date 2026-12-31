import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigStore } from '../src/config.js';
import { run } from '../src/main.js';
import type { RunDependencies } from '../src/main.js';
import { FileTokenStore } from '../src/tokens.js';
import type { StoredTokens } from '../src/tokens.js';
import {
  buildAbsoluteAlarm,
  buildCategory,
  buildLocationAlarm,
  buildTask,
} from './support/fixtures.js';
import { FakeMemServer } from './support/fake-server.js';
import { MemoryTokenStore } from './support/memory-token-store.js';

const NOW = new Date('2026-12-31T00:00:00.000Z');
const TZ = 'Australia/Melbourne';
const HOUR_MS = 60 * 60 * 1000;

let server: FakeMemServer;
let store: MemoryTokenStore;
let dir: string;
let stdout: Array<string>;
let stderr: Array<string>;
let sleeps: Array<number>;
let env: NodeJS.ProcessEnv;

const deps = (): RunDependencies => ({
  env,
  output: {
    line: (text) => stdout.push(text),
    error: (text) => stderr.push(text),
  },
  fetch: server.fetch,
  now: () => NOW,
  // Recorded rather than waited out, but still yields, so a command waiting on the refresh lock
  // lets the one holding it finish.
  sleep: (ms) => {
    sleeps.push(ms);
    return new Promise((resolve) => setTimeout(resolve, 1));
  },
  tz: TZ,
  configDir: dir,
  openTokenStore: () => Promise.resolve(store),
});

const mem = (...argv: Array<string>) => run(argv, deps());

const freshTokens = (): StoredTokens => ({
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: new Date(NOW.getTime() + HOUR_MS).toISOString(),
});

const tokenResponse = (suffix: string) => ({
  status: 200,
  body: {
    access_token: `access-${suffix}`,
    refresh_token: `refresh-${suffix}`,
    expires_in: 900,
    token_type: 'Bearer',
  },
});

beforeEach(async () => {
  server = new FakeMemServer();
  store = new MemoryTokenStore();
  dir = await mkdtemp(join(tmpdir(), 'mem-cli-'));
  stdout = [];
  stderr = [];
  sleeps = [];
  env = {};
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('mem login', () => {
  beforeEach(() => {
    server.on('POST', '/oauth/device/auth', () => ({
      status: 200,
      body: {
        device_code: 'device-1',
        user_code: 'ABCD-EFGH',
        verification_uri: `${server.origin}/oauth/device`,
        verification_uri_complete: `${server.origin}/oauth/device?user_code=ABCD-EFGH`,
        interval: 5,
        expires_in: 600,
      },
    }));
  });

  describe('when the code is confirmed', () => {
    beforeEach(() => {
      server.sequence('POST', '/oauth/token', [
        { status: 400, body: { error: 'authorization_pending' } },
        tokenResponse('new'),
      ]);
    });

    it('stores the tokens and remembers the server', async () => {
      expect(await mem('login', server.origin)).toBe(0);

      expect(store.tokens).toEqual({
        accessToken: 'access-new',
        refreshToken: 'refresh-new',
        expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
      });
      expect(await new ConfigStore(dir).read()).toEqual({ server: server.origin });
    });

    it('asks for the device grant as the CLI client', async () => {
      await mem('login', server.origin);

      expect(server.requestsTo('POST', '/oauth/device/auth')[0]?.body).toEqual({
        client_id: 'mem-cli',
        scope: 'tasks:read tasks:write',
      });
    });

    it('shows where to confirm the code', async () => {
      await mem('login', server.origin);

      expect(stderr.join('\n')).toContain(
        `Open ${server.origin}/oauth/device?user_code=ABCD-EFGH and confirm the code ABCD-EFGH.`,
      );
    });

    it('polls at the interval the server asked for', async () => {
      await mem('login', server.origin);

      expect(sleeps).toEqual([5000, 5000]);
    });
  });

  describe('when the server asks it to slow down', () => {
    beforeEach(() => {
      server.sequence('POST', '/oauth/token', [
        { status: 400, body: { error: 'slow_down' } },
        tokenResponse('new'),
      ]);
    });

    it('waits 5 seconds longer', async () => {
      await mem('login', server.origin);

      expect(sleeps).toEqual([5000, 10000]);
    });
  });

  describe('when the code is refused', () => {
    beforeEach(() => {
      server.on('POST', '/oauth/token', () => ({ status: 400, body: { error: 'access_denied' } }));
    });

    it('fails without storing anything', async () => {
      expect(await mem('login', server.origin)).toBe(1);

      expect(stderr).toContain('Sign-in was refused in the browser.');
      expect(store.tokens).toBeUndefined();
    });
  });

  describe('with no server', () => {
    it('asks for one', async () => {
      expect(await mem('login')).toBe(2);
    });
  });
});

describe('when not signed in', () => {
  it('says to sign in', async () => {
    expect(await mem('today')).toBe(1);

    expect(stderr).toContain('Not signed in. Run mem login <server>.');
  });
});

describe('when signed in', () => {
  let inbox: ReturnType<typeof buildCategory>;
  let fishing: ReturnType<typeof buildCategory>;

  beforeEach(async () => {
    await new ConfigStore(dir).write({ server: server.origin });
    store.tokens = freshTokens();
    inbox = buildCategory({ name: 'Inbox', isInbox: true });
    fishing = buildCategory({ name: 'Fishing' });
    server.on('GET', '/v1/categories', () => ({ status: 200, body: { items: [inbox, fishing] } }));
  });

  describe('mem add', () => {
    let task: ReturnType<typeof buildTask>;

    beforeEach(() => {
      task = buildTask({ title: 'Buy line', priority: 2, categoryId: fishing.id });
      server.on('POST', '/v1/tasks', () => ({ status: 201, body: task }));
    });

    it('sends the text for the server to parse as of now, in the local time zone', async () => {
      await mem('add', 'Buy line #fishing !!2 sat');

      expect(server.requestsTo('POST', '/v1/tasks')[0]?.body).toEqual({
        rawInput: 'Buy line #fishing !!2 sat',
        inputAt: NOW.toISOString(),
        inputTz: TZ,
      });
    });

    it('joins unquoted words', async () => {
      await mem('add', 'Buy', 'line');

      expect(server.requestsTo('POST', '/v1/tasks')[0]?.body).toMatchObject({
        rawInput: 'Buy line',
      });
    });

    it('sends the access token', async () => {
      await mem('add', 'Buy line');

      expect(server.requestsTo('POST', '/v1/tasks')[0]?.authorization).toBe('Bearer access-1');
    });

    it('prints the task', async () => {
      await mem('add', 'Buy line');

      expect(stdout).toEqual([`Added ${task.shortId}  !!2  Buy line  · #Fishing`]);
    });

    it('prints JSON with --json', async () => {
      await mem('add', '--json', 'Buy line');

      expect(JSON.parse(stdout.join('\n'))).toEqual(task);
    });

    it('refuses empty text', async () => {
      expect(await mem('add')).toBe(2);
    });
  });

  describe('mem today', () => {
    let tasks: Array<ReturnType<typeof buildTask> & { overdue: boolean }>;

    beforeEach(() => {
      tasks = [
        {
          ...buildTask({
            title: 'Pay rent',
            priority: 1,
            categoryId: inbox.id,
            deadline: { kind: 'floatingDate', date: '2026-12-30' },
          }),
          overdue: true,
        },
        {
          ...buildTask({
            title: 'Call Sam',
            categoryId: inbox.id,
            doDate: { kind: 'instant', instant: '2026-12-31T22:30:00.000Z' },
          }),
          overdue: false,
        },
      ];
      server.on('GET', '/v1/today', () => ({
        status: 200,
        body: { date: '2026-12-31', tasks },
      }));
    });

    it('sends the system time zone', async () => {
      await mem('today');

      expect(server.requestsTo('GET', '/v1/today')[0]?.query.get('tz')).toBe(TZ);
    });

    it('sends the --tz zone instead', async () => {
      await mem('today', '--tz', 'Europe/London');

      expect(server.requestsTo('GET', '/v1/today')[0]?.query.get('tz')).toBe('Europe/London');
    });

    it('refuses an unknown zone', async () => {
      expect(await mem('today', '--tz', 'Mars/Olympus')).toBe(2);
    });

    it('prints a line per task, with instants in the local zone', async () => {
      await mem('today');

      expect(stdout).toEqual([
        `${tasks[0]?.shortId ?? ''}  !!1  Pay rent  · due 2026-12-30 · #Inbox · overdue`,
        `${tasks[1]?.shortId ?? ''}  !!3  Call Sam  · do 2027-01-01 09:30 · #Inbox`,
      ]);
    });
  });

  describe('mem list', () => {
    beforeEach(() => {
      const first = buildTask({ title: 'Buy line', categoryId: fishing.id });
      const second = buildTask({ title: 'Tie flies', categoryId: fishing.id });
      server.on('GET', '/v1/tasks', ({ query }) =>
        query.get('cursor') === null
          ? { status: 200, body: { items: [first], nextCursor: 'page-2' } }
          : { status: 200, body: { items: [second], nextCursor: null } },
      );
    });

    it('filters by the named category, ignoring case and a leading #', async () => {
      await mem('list', '--category', '#fishing');

      expect(server.requestsTo('GET', '/v1/tasks')[0]?.query.get('category')).toBe(fishing.id);
    });

    it('reads every page', async () => {
      await mem('list');

      expect(stdout).toHaveLength(2);
      expect(server.requestsTo('GET', '/v1/tasks')[1]?.query.get('cursor')).toBe('page-2');
    });

    it('refuses an unknown category', async () => {
      expect(await mem('list', '--category', 'Golf')).toBe(1);

      expect(stderr).toContain("There's no category called Golf.");
    });

    it('refuses an unknown status', async () => {
      expect(await mem('list', '--status', 'someday')).toBe(2);
    });
  });

  describe('mem done', () => {
    beforeEach(() => {
      server.on('POST', '/v1/tasks/0193f6/complete', () => ({
        status: 200,
        body: buildTask({ id: '0193f6c2-0000-7000-8000-000000000000', title: 'Buy line' }),
      }));
    });

    it('completes the task the prefix names', async () => {
      expect(await mem('done', '0193f6')).toBe(0);

      expect(stdout).toEqual(['Completed 0193f6  Buy line']);
    });

    it('needs an ID', async () => {
      expect(await mem('done')).toBe(2);
    });
  });

  describe('mem snooze', () => {
    let task: ReturnType<typeof buildTask>;

    beforeEach(() => {
      task = buildTask({ id: '0193f6c2-0000-7000-8000-000000000000', title: 'Buy line' });
      task.alarms = [buildAbsoluteAlarm(task.id), buildLocationAlarm(task.id)];
      server.on('GET', '/v1/tasks/0193f6', () => ({ status: 200, body: task }));
      for (const alarm of task.alarms) {
        server.on('POST', `/v1/alarms/${alarm.id}/snooze`, ({ body }) => ({
          status: 200,
          body: { ...alarm, snoozedUntil: body },
        }));
      }
    });

    it('snoozes only the time alarms, until now plus the duration', async () => {
      await mem('snooze', '0193f6', '1h30m');

      const snoozed = server.requests.filter((request) => request.path.endsWith('/snooze'));
      expect(snoozed).toHaveLength(1);
      expect(snoozed[0]?.path).toBe(`/v1/alarms/${task.alarms[0]?.id ?? ''}/snooze`);
      expect(snoozed[0]?.body).toEqual({
        until: new Date(NOW.getTime() + 1.5 * HOUR_MS).toISOString(),
      });
    });

    it('refuses a duration it can not read', async () => {
      expect(await mem('snooze', '0193f6', 'later')).toBe(2);
    });

    it('says so when there is nothing to snooze', async () => {
      task.alarms = [buildLocationAlarm(task.id)];

      expect(await mem('snooze', '0193f6', '1h')).toBe(1);
      expect(stderr).toContain('0193f6 has no time alarms to snooze.');
    });
  });

  describe('a request the server refuses', () => {
    beforeEach(() => {
      server.on('POST', '/v1/tasks/abcdef/complete', () => ({
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          detail: 'abcdef matches more than one task. Use more characters.',
        },
      }));
    });

    it("prints the server's explanation", async () => {
      expect(await mem('done', 'abcdef')).toBe(1);

      expect(stderr).toContain(
        'abcdef matches more than one task. Use more characters. (HTTP 409)',
      );
    });
  });

  describe('mem logout', () => {
    it('forgets the tokens', async () => {
      await mem('logout');

      expect(store.tokens).toBeUndefined();
    });
  });

  describe('an unknown command', () => {
    it('fails with usage', async () => {
      expect(await mem('frobnicate')).toBe(2);
    });
  });
});

describe('an access token about to expire', () => {
  beforeEach(async () => {
    await new ConfigStore(dir).write({ server: server.origin });
    store.tokens = { ...freshTokens(), expiresAt: new Date(NOW.getTime() + 30_000).toISOString() };
    server.on('GET', '/v1/today', () => ({ status: 200, body: { date: '2026-12-31', tasks: [] } }));
    server.on('GET', '/v1/categories', () => ({ status: 200, body: { items: [] } }));
  });

  describe('with a working refresh token', () => {
    beforeEach(() => {
      server.on('POST', '/oauth/token', () => tokenResponse('2'));
    });

    it('refreshes it first, and keeps the rotated refresh token', async () => {
      await mem('today');

      expect(server.requestsTo('POST', '/oauth/token')[0]?.body).toEqual({
        grant_type: 'refresh_token',
        refresh_token: 'refresh-1',
        client_id: 'mem-cli',
      });
      expect(server.requestsTo('GET', '/v1/today')[0]?.authorization).toBe('Bearer access-2');
      expect(store.tokens?.refreshToken).toBe('refresh-2');
    });

    it('refreshes once when commands run at the same time', async () => {
      await Promise.all([mem('today'), mem('today'), mem('today')]);

      expect(server.requestsTo('POST', '/oauth/token')).toHaveLength(1);
    });
  });

  describe('with a revoked grant', () => {
    beforeEach(() => {
      server.on('POST', '/oauth/token', () => ({ status: 400, body: { error: 'invalid_grant' } }));
    });

    it('forgets the tokens and says to sign in again', async () => {
      expect(await mem('today')).toBe(1);

      expect(store.tokens).toBeUndefined();
      expect(stderr).toContain('Your sign-in expired or was revoked. Run mem login.');
    });
  });
});

describe('FileTokenStore', () => {
  const instance = () => new FileTokenStore(join(dir, 'nested', 'tokens.json'));

  it('writes a file only its owner can read', async () => {
    await instance().write(freshTokens());

    const { mode } = await stat(join(dir, 'nested', 'tokens.json'));
    expect(mode.toString(8).slice(-3)).toBe('600');
  });

  it('reads back what it wrote', async () => {
    await instance().write(freshTokens());

    expect(await instance().read()).toEqual(freshTokens());
  });

  it('forgets the tokens on clear', async () => {
    await instance().write(freshTokens());
    await instance().clear();

    await expect(readFile(join(dir, 'nested', 'tokens.json'))).rejects.toThrow();
  });
});
