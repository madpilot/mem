import type { MemClient, Schemas } from '@mem/client-ts';

export type Category = Schemas['Category'];
export type NewCategory = Schemas['CategoryCreate'];
export type CategoryPatch = Schemas['CategoryPatch'];
export type Task = Schemas['Task'];
export type TodayList = Schemas['TodayList'];
export type TaskDate = Schemas['TaskDate'];
export type NewTask = Schemas['StructuredTaskCreate'];
export type TaskPatch = Schemas['TaskPatch'];
type TaskQuery = { status: Schemas['TaskStatus']; parent?: string };
export type Alarm = Schemas['Alarm'];
export type NewAlarm = Schemas['AlarmCreate'];
export type Place = Schemas['Place'];
export type NewPlace = Schemas['PlaceCreate'];
export type PlacePatch = Schemas['PlacePatch'];
export type FocusProfile = Schemas['FocusProfile'];
export type NewFocusProfile = Schemas['FocusProfileCreate'];
export type FocusProfilePatch = Schemas['FocusProfilePatch'];
export type Grant = Schemas['Grant'];
export type Passkey = Schemas['Passkey'];
export type AuditEvent = Schemas['AuditEvent'];
export type AuditEventPage = Schemas['AuditEventPage'];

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
  /** With `includingSubTasks`, its open sub-tasks are completed too. */
  completeTask(id: string, includingSubTasks?: boolean): Promise<Task>;
  /** The task's sub-tasks, open ones first, then completed ones. */
  subTasks(parentId: string): Promise<Array<Task>>;
  reopenTask(id: string): Promise<Task>;
  /** `keepalive` lets the request outlive the page, for a delete sent as the tab closes. */
  deleteTask(id: string, keepalive?: boolean): Promise<void>;
  createCategory(category: NewCategory): Promise<Category>;
  updateCategory(id: string, patch: CategoryPatch): Promise<Category>;
  /** Moves its tasks to its parent, or the Inbox, and its children up a level. */
  deleteCategory(id: string, keepalive?: boolean): Promise<void>;
  createAlarm(taskId: string, alarm: NewAlarm): Promise<Alarm>;
  deleteAlarm(id: string): Promise<void>;
  places(): Promise<Array<Place>>;
  createPlace(place: NewPlace): Promise<Place>;
  updatePlace(id: string, patch: PlacePatch): Promise<Place>;
  /** Also deletes the location alarms that use it. */
  deletePlace(id: string): Promise<void>;
  focusProfiles(): Promise<Array<FocusProfile>>;
  createFocusProfile(profile: NewFocusProfile): Promise<FocusProfile>;
  updateFocusProfile(id: string, patch: FocusProfilePatch): Promise<FocusProfile>;
  deleteFocusProfile(id: string): Promise<void>;
  grants(): Promise<Array<Grant>>;
  revokeGrant(id: string): Promise<void>;
  passkeys(): Promise<Array<Passkey>>;
  /** A page of the audit log, newest first. Without a cursor, the first page. */
  auditEvents(cursor?: string): Promise<AuditEventPage>;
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
    return this.everyPage({ status: 'open' });
  }

  async subTasks(parentId: string): Promise<Array<Task>> {
    const [open, completed] = await Promise.all([
      this.everyPage({ status: 'open', parent: parentId }),
      this.everyPage({ status: 'completed', parent: parentId }),
    ]);
    return [...open, ...completed];
  }

  private async everyPage(query: TaskQuery): Promise<Array<Task>> {
    const tasks: Array<Task> = [];
    let cursor: string | undefined;
    do {
      const page = this.unwrap(
        await this.client.GET('/v1/tasks', {
          params: {
            query: { ...query, limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) },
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

  async completeTask(id: string, includingSubTasks = false): Promise<Task> {
    return this.unwrap(
      await this.client.POST('/v1/tasks/{id}/complete', {
        params: { path: { id }, query: { subtasks: includingSubTasks } },
      }),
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
    this.checkGone(response);
  }

  async createCategory(category: NewCategory): Promise<Category> {
    return this.unwrap(await this.client.POST('/v1/categories', { body: category }));
  }

  async updateCategory(id: string, patch: CategoryPatch): Promise<Category> {
    return this.unwrap(
      await this.client.PATCH('/v1/categories/{id}', { params: { path: { id } }, body: patch }),
    );
  }

  async deleteCategory(id: string, keepalive = false): Promise<void> {
    const { response } = await this.client.DELETE('/v1/categories/{id}', {
      params: { path: { id } },
      keepalive,
    });
    this.checkGone(response);
  }

  async createAlarm(taskId: string, alarm: NewAlarm): Promise<Alarm> {
    return this.unwrap(
      await this.client.POST('/v1/tasks/{id}/alarms', {
        params: { path: { id: taskId } },
        body: alarm,
      }),
    );
  }

  async deleteAlarm(id: string): Promise<void> {
    const { response } = await this.client.DELETE('/v1/alarms/{id}', {
      params: { path: { id } },
    });
    this.checkGone(response);
  }

  async places(): Promise<Array<Place>> {
    return this.unwrap(await this.client.GET('/v1/places')).items;
  }

  async createPlace(place: NewPlace): Promise<Place> {
    return this.unwrap(await this.client.POST('/v1/places', { body: place }));
  }

  async updatePlace(id: string, patch: PlacePatch): Promise<Place> {
    return this.unwrap(
      await this.client.PATCH('/v1/places/{id}', { params: { path: { id } }, body: patch }),
    );
  }

  async deletePlace(id: string): Promise<void> {
    const { response } = await this.client.DELETE('/v1/places/{id}', {
      params: { path: { id } },
    });
    this.checkGone(response);
  }

  async focusProfiles(): Promise<Array<FocusProfile>> {
    return this.unwrap(await this.client.GET('/v1/focus-profiles')).items;
  }

  async createFocusProfile(profile: NewFocusProfile): Promise<FocusProfile> {
    return this.unwrap(await this.client.POST('/v1/focus-profiles', { body: profile }));
  }

  async updateFocusProfile(id: string, patch: FocusProfilePatch): Promise<FocusProfile> {
    return this.unwrap(
      await this.client.PATCH('/v1/focus-profiles/{id}', { params: { path: { id } }, body: patch }),
    );
  }

  async deleteFocusProfile(id: string): Promise<void> {
    const { response } = await this.client.DELETE('/v1/focus-profiles/{id}', {
      params: { path: { id } },
    });
    this.checkGone(response);
  }

  async grants(): Promise<Array<Grant>> {
    return this.unwrap(await this.client.GET('/v1/account/grants')).items;
  }

  async revokeGrant(id: string): Promise<void> {
    const { response } = await this.client.DELETE('/v1/account/grants/{id}', {
      params: { path: { id } },
    });
    this.checkGone(response);
  }

  async passkeys(): Promise<Array<Passkey>> {
    return this.unwrap(await this.client.GET('/v1/account/passkeys')).items;
  }

  async auditEvents(cursor?: string): Promise<AuditEventPage> {
    return this.unwrap(
      await this.client.GET('/v1/account/audit', {
        params: { query: cursor === undefined ? {} : { cursor } },
      }),
    );
  }

  async signOut(): Promise<void> {
    await this.fetch('/auth/web/logout', { method: 'POST', credentials: 'same-origin' });
  }

  private check(response: Response): void {
    if (response.status === 401) {
      throw new SignedOutError('The session has ended.');
    }
  }

  /** For a delete: already gone is what it wants. */
  private checkGone(response: Response): void {
    this.check(response);
    if (!response.ok && response.status !== 404) {
      throw new ApiError(`The server answered ${String(response.status)}.`);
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
