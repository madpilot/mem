import type { MemClient, Schemas } from '@mem/client-ts';

export type Category = Schemas['Category'];
export type Task = Schemas['Task'];
export type TodayList = Schemas['TodayList'];
export type TaskDate = Schemas['TaskDate'];
export type NewTask = Schemas['StructuredTaskCreate'];
export type TaskPatch = Schemas['TaskPatch'];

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
  task(id: string): Promise<Task>;
  createTask(task: NewTask): Promise<Task>;
  updateTask(id: string, patch: TaskPatch): Promise<Task>;
  completeTask(id: string): Promise<Task>;
  reopenTask(id: string): Promise<Task>;
  /** `keepalive` lets the request outlive the page, for a delete sent as the tab closes. */
  deleteTask(id: string, keepalive?: boolean): Promise<void>;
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

  async task(id: string): Promise<Task> {
    return this.unwrap(await this.client.GET('/v1/tasks/{id}', { params: { path: { id } } }));
  }

  async createTask(task: NewTask): Promise<Task> {
    return this.unwrap(await this.client.POST('/v1/tasks', { body: task }));
  }

  async updateTask(id: string, patch: TaskPatch): Promise<Task> {
    return this.unwrap(
      await this.client.PATCH('/v1/tasks/{id}', { params: { path: { id } }, body: patch }),
    );
  }

  async completeTask(id: string): Promise<Task> {
    return this.unwrap(
      await this.client.POST('/v1/tasks/{id}/complete', { params: { path: { id } } }),
    );
  }

  async reopenTask(id: string): Promise<Task> {
    return this.unwrap(
      await this.client.POST('/v1/tasks/{id}/reopen', { params: { path: { id } } }),
    );
  }

  async deleteTask(id: string, keepalive = false): Promise<void> {
    const { response } = await this.client.DELETE('/v1/tasks/{id}', {
      params: { path: { id } },
      keepalive,
    });
    this.check(response);
    // Already gone is what a delete wants.
    if (!response.ok && response.status !== 404) {
      throw new ApiError(`The server answered ${String(response.status)}.`);
    }
  }

  async signOut(): Promise<void> {
    await this.fetch('/auth/web/logout', { method: 'POST', credentials: 'same-origin' });
  }

  private check(response: Response): void {
    if (response.status === 401) {
      throw new SignedOutError('The session has ended.');
    }
  }

  private unwrap<DATA>(result: Result<DATA>): DATA {
    this.check(result.response);
    if (result.data === undefined) {
      throw new ApiError(`The server answered ${String(result.response.status)}.`);
    }
    return result.data;
  }
}
