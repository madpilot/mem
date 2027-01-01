import type { MemClient, Schemas } from '@mem/client-ts';
import { parseDuration } from './duration.js';
import { CliError, usageError } from './errors.js';
import { formatInstant, formatTask } from './format.js';
import type { Output } from './output.js';

type Task = Schemas['Task'];
type Category = Schemas['Category'];

/** What every API command needs. */
export type CommandContext = {
  client: MemClient;
  output: Output;
  now: () => Date;
  /** The IANA time zone dates are shown and parsed in. */
  tz: string;
  json: boolean;
};

export type ListOptions = {
  category: string | undefined;
  status: Schemas['TaskStatus'] | undefined;
  search: string | undefined;
};

type ApiResult<DATA> = {
  data?: DATA;
  error?: unknown;
  response: Response;
};

const problemDetail = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('detail' in error && typeof error.detail === 'string') {
    return error.detail;
  }
  if ('title' in error && typeof error.title === 'string') {
    return error.title;
  }
  return undefined;
};

/** The response body, or a `CliError` with the server's explanation. */
const unwrap = <DATA>(result: ApiResult<DATA>): DATA => {
  if (result.data !== undefined) {
    return result.data;
  }
  const detail = problemDetail(result.error) ?? result.response.statusText;
  throw new CliError(`${detail} (HTTP ${String(result.response.status)})`);
};

const printJson = (output: Output, value: unknown): void => {
  output.line(JSON.stringify(value, null, 2));
};

const categoryNames = async (client: MemClient): Promise<Map<string, string>> => {
  const { items } = unwrap(await client.GET('/v1/categories'));
  return new Map(items.map((category) => [category.id, category.name]));
};

const printTasks = (
  ctx: CommandContext,
  tasks: Array<Task & { overdue?: boolean }>,
  names: Map<string, string>,
): void => {
  if (tasks.length === 0) {
    ctx.output.line('Nothing here.');
    return;
  }
  for (const task of tasks) {
    ctx.output.line(
      formatTask(task, ctx.tz, {
        categoryName: names.get(task.categoryId),
        overdue: task.overdue ?? false,
      }),
    );
  }
};

/** `mem add`: the server parses the text as of now, in the CLI's time zone. */
export const add = async (ctx: CommandContext, text: string): Promise<void> => {
  if (text.trim() === '') {
    throw usageError('Say what the task is, such as: mem add "Buy line #fishing !!2 sat"');
  }
  const task = unwrap(
    await ctx.client.POST('/v1/tasks', {
      body: { rawInput: text, inputAt: ctx.now().toISOString(), inputTz: ctx.tz },
    }),
  );
  if (ctx.json) {
    printJson(ctx.output, task);
    return;
  }
  const names = await categoryNames(ctx.client);
  ctx.output.line(
    `Added ${formatTask(task, ctx.tz, { categoryName: names.get(task.categoryId), overdue: false })}`,
  );
};

export const today = async (ctx: CommandContext): Promise<void> => {
  const list = unwrap(await ctx.client.GET('/v1/today', { params: { query: { tz: ctx.tz } } }));
  if (ctx.json) {
    printJson(ctx.output, list);
    return;
  }
  printTasks(ctx, list.tasks, await categoryNames(ctx.client));
};

const findCategory = (categories: Array<Category>, name: string): Category => {
  const wanted = name.replace(/^#/, '').toLowerCase();
  const found = categories.find((category) => category.name.toLowerCase() === wanted);
  if (found === undefined) {
    throw new CliError(`There's no category called ${name}.`);
  }
  return found;
};

export const list = async (ctx: CommandContext, options: ListOptions): Promise<void> => {
  const { items: categories } = unwrap(await ctx.client.GET('/v1/categories'));
  const category =
    options.category === undefined ? undefined : findCategory(categories, options.category).id;
  const tasks: Array<Task> = [];
  let cursor: string | undefined;
  do {
    const page = unwrap(
      await ctx.client.GET('/v1/tasks', {
        params: {
          query: {
            ...(category === undefined ? {} : { category }),
            ...(options.status === undefined ? {} : { status: options.status }),
            ...(options.search === undefined ? {} : { q: options.search }),
            ...(cursor === undefined ? {} : { cursor }),
            limit: 500,
          },
        },
      }),
    );
    tasks.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);

  if (ctx.json) {
    printJson(ctx.output, tasks);
    return;
  }
  printTasks(ctx, tasks, new Map(categories.map((entry) => [entry.id, entry.name])));
};

export const done = async (ctx: CommandContext, ref: string): Promise<void> => {
  const task = unwrap(
    await ctx.client.POST('/v1/tasks/{id}/complete', { params: { path: { id: ref } } }),
  );
  if (ctx.json) {
    printJson(ctx.output, task);
    return;
  }
  ctx.output.line(`Completed ${task.shortId}  ${task.title}`);
};

/** Snoozes every time-based alarm on a task. Location alarms have nothing to snooze. */
export const snooze = async (ctx: CommandContext, ref: string, duration: string): Promise<void> => {
  const ms = parseDuration(duration);
  if (ms === undefined) {
    throw usageError(`${duration} isn't a duration. Try 15m, 1h, 2d or 1h30m.`);
  }
  const task = unwrap(await ctx.client.GET('/v1/tasks/{id}', { params: { path: { id: ref } } }));
  const timed = task.alarms.filter((alarm) => alarm.kind !== 'location');
  if (timed.length === 0) {
    throw new CliError(`${task.shortId} has no time alarms to snooze.`);
  }
  const until = new Date(ctx.now().getTime() + ms).toISOString();
  const snoozed: Array<Schemas['Alarm']> = [];
  for (const alarm of timed) {
    snoozed.push(
      unwrap(
        await ctx.client.POST('/v1/alarms/{id}/snooze', {
          params: { path: { id: alarm.id } },
          body: { until },
        }),
      ),
    );
  }
  if (ctx.json) {
    printJson(ctx.output, snoozed);
    return;
  }
  ctx.output.line(`Snoozed ${task.shortId}  ${task.title} until ${formatInstant(until, ctx.tz)}`);
};
