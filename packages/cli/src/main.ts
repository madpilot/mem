import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createMemClient } from '@mem/client-ts';
import type { Schemas } from '@mem/client-ts';
import { add, done, list, snooze, today } from './commands.js';
import type { CommandContext } from './commands.js';
import { ConfigStore } from './config.js';
import { CliError, usageError } from './errors.js';
import { FileLock } from './lock.js';
import type { Sleep } from './lock.js';
import { pollForTokens, startDeviceLogin } from './oauth.js';
import type { Output } from './output.js';
import { Session } from './session.js';
import type { TokenStore } from './tokens.js';

/** Everything `run` touches outside itself, so tests can replace it. */
export type RunDependencies = {
  env: NodeJS.ProcessEnv;
  output: Output;
  fetch: typeof fetch;
  now: () => Date;
  sleep: Sleep;
  /** The system time zone. */
  tz: string;
  configDir: string;
  /** Opens the token store for a server origin. */
  openTokenStore: (server: string) => Promise<TokenStore>;
};

export const HELP = `Usage: mem <command> [options]

Commands:
  login [server]           Sign in, such as: mem login https://mem.example.com
  logout                   Forget the stored sign-in
  add <text>               Add a task: mem add "Buy line #fishing !!2 sat"
  today                    Show today's tasks
  list                     List open tasks
  done <id>                Complete a task
  snooze <id> <duration>   Snooze a task's alarms, such as: mem snooze 0193f6 1h

Options:
  --json                   Print machine-readable JSON
  --tz <zone>              Use this IANA time zone instead of the system's
  --category <name>        list: only tasks in this category
  --status <open|completed>  list: which tasks to show (default open)
  --search <text>          list: only tasks whose title or notes contain this
  --server <origin>        Use this server instead of the one you signed in to
  -h, --help               Show this help

IDs can be shortened to any unique prefix of at least 6 characters.`;

const OPTIONS = {
  json: { type: 'boolean', default: false },
  tz: { type: 'string' },
  category: { type: 'string' },
  status: { type: 'string' },
  search: { type: 'string' },
  server: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

const STATUSES: ReadonlyArray<Schemas['TaskStatus']> = ['open', 'completed'];

const parseStatus = (value: string | undefined): Schemas['TaskStatus'] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const status = STATUSES.find((candidate) => candidate === value);
  if (status === undefined) {
    throw usageError(`--status must be open or completed, not ${value}.`);
  }
  return status;
};

const originOf = (server: string): string => {
  try {
    const url = new URL(server);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error(url.protocol);
    }
    return url.origin;
  } catch {
    throw usageError(`${server} isn't a server URL. Try https://mem.example.com.`);
  }
};

const isValidZone = (tz: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const requireArgument = (value: string | undefined, message: string): string => {
  if (value === undefined || value === '') {
    throw usageError(message);
  }
  return value;
};

/** Runs one command line. Returns the exit code. */
export const run = async (argv: Array<string>, deps: RunDependencies): Promise<number> => {
  try {
    await dispatch(argv, deps);
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      deps.output.error(error.message);
      if (error.exitCode === 2) {
        deps.output.error('Run mem --help for usage.');
      }
      return error.exitCode;
    }
    throw error;
  }
};

const dispatch = async (argv: Array<string>, deps: RunDependencies): Promise<void> => {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw usageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || command === 'help') {
    deps.output.line(HELP);
    return;
  }

  const config = new ConfigStore(deps.configDir);
  const lock = new FileLock(join(deps.configDir, 'refresh.lock'), deps.sleep);
  const oauth = { fetch: deps.fetch, sleep: deps.sleep, now: deps.now };

  if (command === 'login') {
    const server = originOf(
      requireArgument(
        rest[0] ?? values.server ?? deps.env.MEM_SERVER ?? (await config.read())?.server,
        'Say which server to sign in to, such as: mem login https://mem.example.com',
      ),
    );
    const authorization = await startDeviceLogin(server, oauth);
    deps.output.error(
      `Open ${authorization.verificationUriComplete ?? authorization.verificationUri} and confirm the code ${authorization.userCode}.`,
    );
    const tokens = await pollForTokens(server, authorization, oauth);
    const store = await deps.openTokenStore(server);
    await store.write(tokens);
    await config.write({ server });
    if (values.json) {
      deps.output.line(JSON.stringify({ server, tokenStore: store.description }, null, 2));
    } else {
      deps.output.line(`Signed in to ${server}. Tokens are kept in ${store.description}.`);
    }
    return;
  }

  const configured = values.server ?? deps.env.MEM_SERVER ?? (await config.read())?.server;
  if (configured === undefined) {
    throw new CliError('Not signed in. Run mem login <server>.');
  }
  const server = originOf(configured);
  const store = await deps.openTokenStore(server);

  if (command === 'logout') {
    await store.clear();
    deps.output.line(`Signed out of ${server}.`);
    return;
  }

  const tz = values.tz ?? deps.tz;
  if (!isValidZone(tz)) {
    throw usageError(`${tz} isn't a time zone. Try one such as Australia/Melbourne.`);
  }
  const session = new Session(server, store, lock, oauth);
  const ctx: CommandContext = {
    client: createMemClient({
      baseUrl: server,
      accessToken: () => session.accessToken(),
      fetch: deps.fetch,
    }),
    output: deps.output,
    now: deps.now,
    tz,
    json: values.json,
  };

  switch (command) {
    case 'add':
      await add(ctx, rest.join(' '));
      return;
    case 'today':
      await today(ctx);
      return;
    case 'list':
      await list(ctx, {
        category: values.category,
        status: parseStatus(values.status),
        search: values.search,
      });
      return;
    case 'done':
      await done(ctx, requireArgument(rest[0], 'Say which task, such as: mem done 0193f6'));
      return;
    case 'snooze':
      await snooze(
        ctx,
        requireArgument(rest[0], 'Say which task, such as: mem snooze 0193f6 1h'),
        requireArgument(rest[1], 'Say for how long, such as: mem snooze 0193f6 1h'),
      );
      return;
    default:
      throw usageError(`There's no ${command} command.`);
  }
};
