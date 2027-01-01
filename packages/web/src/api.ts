import type { MemClient, Schemas } from '@mem/client-ts';

export type Category = Schemas['Category'];
export type Task = Schemas['Task'];
export type TodayList = Schemas['TodayList'];

/** The session has ended, or never started: the browser has to sign in. */
export class SignedOutError extends Error {
  override name = 'SignedOutError';
}

/** The server answered, but not with what was asked for. */
export class ApiError extends Error {
  override name = 'ApiError';
}

/** What the web app reads from and writes to the server. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a class implements it
export interface MemApi {
  categories(): Promise<Array<Category>>;
  today(timeZone: string): Promise<TodayList>;
  /** Every open task, across every page. */
  openTasks(): Promise<Array<Task>>;
  signOut(): Promise<void>;
}

type Result<DATA> = {
  data?: DATA;
  response: Response;
};

const PAGE_SIZE = 500;

/** The API over HTTP, signed in with the session cookie. */
export class HttpMemApi implements MemApi {
  constructor(
    private readonly client: MemClient,
    private readonly fetch: typeof globalThis.fetch = globalThis.fetch,
  ) {}

  async categories(): Promise<Array<Category>> {
    return this.unwrap(await this.client.GET('/v1/categories')).items;
  }

  async today(timeZone: string): Promise<TodayList> {
    return this.unwrap(await this.client.GET('/v1/today', { params: { query: { tz: timeZone } } }));
  }

  async openTasks(): Promise<Array<Task>> {
    const tasks: Array<Task> = [];
    let cursor: string | undefined;
    do {
      const page = this.unwrap(
        await this.client.GET('/v1/tasks', {
          params: {
            query: {
              status: 'open',
              limit: PAGE_SIZE,
              ...(cursor === undefined ? {} : { cursor }),
            },
          },
        }),
      );
      tasks.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return tasks;
  }

  async signOut(): Promise<void> {
    await this.fetch('/auth/web/logout', { method: 'POST', credentials: 'same-origin' });
  }

  private unwrap<DATA>(result: Result<DATA>): DATA {
    if (result.response.status === 401) {
      throw new SignedOutError('The session has ended.');
    }
    if (result.data === undefined) {
      throw new ApiError(`The server answered ${String(result.response.status)}.`);
    }
    return result.data;
  }
}
