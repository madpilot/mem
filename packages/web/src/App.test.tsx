import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, SignedOutError } from './api.js';
import type {
  Alarm,
  AuditEvent,
  AuditEventPage,
  Category,
  CategoryPatch,
  FocusProfile,
  FocusProfilePatch,
  Grant,
  MemApi,
  NewAlarm,
  NewCategory,
  NewFocusProfile,
  NewPlace,
  NewTask,
  Passkey,
  Place,
  PlacePatch,
  Task,
  TaskPatch,
  TodayList,
} from './api.js';
import { App } from './App.js';
import type { Coordinates } from './dependencies.js';
import type { LiveSocket } from './live.js';
import { alarmBase, buildCategory, buildPlace, buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';
const TODAY = '2027-01-01';
const on = (date: string) => ({ kind: 'floatingDate', date }) as const;
// Short, so a test can wait it out, but long enough for a click to land inside it.
const UNDO_WINDOW_MS = 300;
const NOW = `${TODAY}T01:00:00.000Z`;

class FakeMemApi implements MemApi {
  categoryList: Array<Category> = [];
  todayList: TodayList = { date: TODAY, tasks: [] };
  tasks: Array<Task> = [];
  completedTasks: Array<Task> = [];
  createdCategories: Array<NewCategory> = [];
  categoryPatches: Array<CategoryPatch> = [];
  deletedCategories: Array<string> = [];
  signedOut = false;
  todayCalls = 0;
  signOutCalls = 0;
  inboxId = '';
  created: Array<NewTask> = [];
  patches: Array<TaskPatch> = [];
  completed: Array<string> = [];
  reopened: Array<string> = [];
  deleted: Array<string> = [];
  profiles: Array<FocusProfile> = [];
  createdProfiles: Array<NewFocusProfile> = [];
  profilePatches: Array<FocusProfilePatch> = [];
  deletedProfiles: Array<string> = [];
  grantList: Array<Grant> = [];
  revoked: Array<string> = [];
  passkeyList: Array<Passkey> = [];
  auditPages = new Map<string, AuditEventPage>();
  placeList: Array<Place> = [];
  createdAlarms: Array<NewAlarm> = [];
  alarmsFail = false;
  deletedAlarms: Array<string> = [];
  createdPlaces: Array<NewPlace> = [];
  placePatches: Array<PlacePatch> = [];
  deletedPlaces: Array<string> = [];

  categories(): Promise<Array<Category>> {
    return this.answer(this.categoryList);
  }

  createCategory(category: NewCategory): Promise<Category> {
    this.createdCategories.push(category);
    const created = buildCategory({ name: category.name, parentId: category.parentId ?? null });
    this.categoryList = [...this.categoryList, created];
    return this.answer(created);
  }

  updateCategory(id: string, patch: CategoryPatch): Promise<Category> {
    this.categoryPatches.push(patch);
    this.categoryList = this.categoryList.map((category) =>
      category.id === id ? { ...category, ...patch } : category,
    );
    return this.answer(this.categoryList.find((category) => category.id === id) ?? buildCategory());
  }

  async deleteCategory(id: string): Promise<void> {
    this.deletedCategories.push(id);
    this.categoryList = this.categoryList.filter((category) => category.id !== id);
    await this.answer(undefined);
  }

  today(): Promise<TodayList> {
    this.todayCalls += 1;
    return this.answer(this.todayList);
  }

  openTasks(): Promise<Array<Task>> {
    return this.answer(this.tasks);
  }

  subTasks(parentId: string): Promise<Array<Task>> {
    return this.answer(
      [...this.tasks, ...this.completedTasks].filter((task) => task.parentTaskId === parentId),
    );
  }

  task(id: string): Promise<Task> {
    const task = this.tasks.find((candidate) => candidate.id === id);
    return task === undefined ? Promise.reject(new ApiError('Not found.')) : this.answer(task);
  }

  createTask(task: NewTask): Promise<Task> {
    this.created.push(task);
    const { categoryId = this.inboxId, ...rest } = task;
    const created = buildTask({ ...rest, categoryId });
    this.tasks = [...this.tasks, created];
    return this.answer(created);
  }

  updateTask(id: string, patch: TaskPatch): Promise<Task> {
    this.patches.push(patch);
    const { title, priority, categoryId } = patch;
    this.tasks = this.tasks.map((task) =>
      task.id === id
        ? {
            ...task,
            title: title ?? task.title,
            priority: priority ?? task.priority,
            categoryId: categoryId ?? task.categoryId,
          }
        : task,
    );
    return this.task(id);
  }

  completeTask(id: string, includingSubTasks = false): Promise<Task> {
    this.completed.push(includingSubTasks ? `${id} and its sub-tasks` : id);
    return this.takeOut(id);
  }

  reopenTask(id: string): Promise<Task> {
    this.reopened.push(id);
    return Promise.resolve(buildTask({ id }));
  }

  async deleteTask(id: string): Promise<void> {
    this.deleted.push(id);
    await this.takeOut(id);
  }

  focusProfiles(): Promise<Array<FocusProfile>> {
    return this.answer(this.profiles);
  }

  createFocusProfile(profile: NewFocusProfile): Promise<FocusProfile> {
    this.createdProfiles.push(profile);
    const created = buildProfile({ ...profile });
    this.profiles = [...this.profiles, created];
    return this.answer(created);
  }

  updateFocusProfile(id: string, patch: FocusProfilePatch): Promise<FocusProfile> {
    this.profilePatches.push(patch);
    const updated = buildProfile({ id, ...patch });
    return this.answer(updated);
  }

  deleteFocusProfile(id: string): Promise<void> {
    this.deletedProfiles.push(id);
    this.profiles = this.profiles.filter((profile) => profile.id !== id);
    return Promise.resolve();
  }

  grants(): Promise<Array<Grant>> {
    return this.answer(this.grantList);
  }

  revokeGrant(id: string): Promise<void> {
    this.revoked.push(id);
    this.grantList = this.grantList.filter((grant) => grant.id !== id);
    return Promise.resolve();
  }

  passkeys(): Promise<Array<Passkey>> {
    return this.answer(this.passkeyList);
  }

  auditEvents(cursor?: string): Promise<AuditEventPage> {
    return this.answer(this.auditPages.get(cursor ?? '') ?? { items: [], nextCursor: null });
  }

  signOut(): Promise<void> {
    this.signOutCalls += 1;
    return Promise.resolve();
  }

  createAlarm(taskId: string, alarm: NewAlarm): Promise<Alarm> {
    if (this.alarmsFail) {
      return Promise.reject(new ApiError('The server is down.'));
    }
    this.createdAlarms.push(alarm);
    const created: Alarm = { ...alarmBase({ taskId }), ...alarm };
    this.tasks = this.tasks.map((task) =>
      task.id === taskId ? { ...task, alarms: [...task.alarms, created] } : task,
    );
    return this.answer(created);
  }

  async deleteAlarm(id: string): Promise<void> {
    this.deletedAlarms.push(id);
    this.tasks = this.tasks.map((task) => ({
      ...task,
      alarms: task.alarms.filter((alarm) => alarm.id !== id),
    }));
    await this.answer(undefined);
  }

  places(): Promise<Array<Place>> {
    return this.answer(this.placeList);
  }

  createPlace(place: NewPlace): Promise<Place> {
    this.createdPlaces.push(place);
    const created = buildPlace({ ...place, address: place.address ?? null });
    this.placeList = [...this.placeList, created];
    return this.answer(created);
  }

  updatePlace(id: string, patch: PlacePatch): Promise<Place> {
    this.placePatches.push(patch);
    this.placeList = this.placeList.map((place) =>
      place.id === id ? { ...place, ...patch } : place,
    );
    return this.answer(this.placeList.find((place) => place.id === id) ?? buildPlace());
  }

  async deletePlace(id: string): Promise<void> {
    this.deletedPlaces.push(id);
    this.placeList = this.placeList.filter((place) => place.id !== id);
    await this.answer(undefined);
  }

  private takeOut(id: string): Promise<Task> {
    const task = this.tasks.find((candidate) => candidate.id === id) ?? buildTask({ id });
    this.tasks = this.tasks.filter((candidate) => candidate.id !== id);
    return this.answer(task);
  }

  private answer<VALUE>(value: VALUE): Promise<VALUE> {
    return this.signedOut
      ? Promise.reject(new SignedOutError('The session has ended.'))
      : Promise.resolve(value);
  }
}

const buildProfile = (overrides: Partial<FocusProfile> = {}): FocusProfile => ({
  id: crypto.randomUUID(),
  name: 'Driving',
  hiddenCategoryIds: [],
  notifyOnActivate: false,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  ...overrides,
});

const buildEvent = (overrides: Partial<AuditEvent> = {}): AuditEvent => ({
  id: crypto.randomUUID(),
  type: 'login.succeeded',
  clientId: 'mem-web',
  ip: '203.0.113.7',
  userAgent: null,
  details: {},
  createdAt: '2027-01-01T00:00:00Z',
  ...overrides,
});

// jsdom has no DataTransfer, so drag events carry this in its place.
class FakeDataTransfer {
  dropEffect = 'none';
  effectAllowed = 'uninitialized';
  private data = new Map<string, string>();

  get types(): Array<string> {
    return [...this.data.keys()];
  }

  setData(format: string, value: string): void {
    this.data.set(format, value);
  }

  getData(format: string): string {
    return this.data.get(format) ?? '';
  }
}

class FakeSocket implements LiveSocket {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  says(seq: string): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ seq }) }));
  }

  close(): void {
    // Nothing to close.
  }
}

describe('App', () => {
  let api: FakeMemApi;
  let sockets: Array<FakeSocket>;
  let signIns: number;
  let inbox: Category;
  let work: Category;
  let here: Coordinates | undefined;

  const subject = (path = '/today') =>
    render(
      <App
        initialPath={path}
        dependencies={{
          api,
          openSocket: () => {
            const socket = new FakeSocket();
            sockets.push(socket);
            return socket;
          },
          streamUrl: 'ws://mem.test/v1/changes/stream',
          signIn: () => {
            signIns += 1;
          },
          timeZone: TZ,
          locale: 'en-AU',
          now: () => new Date(NOW),
          undoWindowMs: UNDO_WINDOW_MS,
          locate: () => Promise.resolve(here),
        }}
      />,
    );

  beforeEach(() => {
    here = undefined;
    api = new FakeMemApi();
    sockets = [];
    signIns = 0;
    inbox = buildCategory({ name: 'Inbox', isInbox: true });
    work = buildCategory({ name: 'Work' });
    api.categoryList = [inbox, work];
    api.inboxId = inbox.id;
  });

  describe('on Today', () => {
    beforeEach(() => {
      api.todayList = {
        date: TODAY,
        tasks: [
          {
            ...buildTask({ title: 'File the tax return', deadline: on('2026-12-31') }),
            overdue: true,
          },
          {
            ...buildTask({ title: 'Reply to the strata email', doDate: on('2026-12-31') }),
            overdue: true,
          },
          {
            ...buildTask({ title: 'Send the report', doDate: on(TODAY), categoryId: work.id }),
            overdue: false,
          },
        ],
      };
    });

    it('leads with deadlines, then late do dates, then today', async () => {
      subject();

      const deadlines = await screen.findByRole('region', { name: 'Deadlines' });
      expect(within(deadlines).getByText('File the tax return')).toBeDefined();
      expect(
        within(screen.getByRole('region', { name: 'Overdue' })).getByText(
          'Reply to the strata email',
        ),
      ).toBeDefined();
      expect(
        within(screen.getByRole('region', { name: '1 Jan · Today · Friday' })).getByText(
          'Send the report',
        ),
      ).toBeDefined();
    });

    it('moves late do dates to the day picked, leaving deadlines, and back on Undo', async () => {
      api.tasks = api.todayList.tasks;
      subject();

      await userEvent.click(await screen.findByRole('button', { name: 'Reschedule' }));
      const picker = screen.getByRole('dialog', { name: 'Do Date' });
      await userEvent.click(within(picker).getByRole('button', { name: /^Tomorrow/ }));

      expect(await screen.findByText('1 task rescheduled')).toBeDefined();
      expect(api.patches).toEqual([{ doDate: on('2027-01-02') }]);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => {
        expect(api.patches).toEqual([{ doDate: on('2027-01-02') }, { doDate: on('2026-12-31') }]);
      });
    });

    it('names each task’s category', async () => {
      subject();

      const main = screen.getByRole('main');

      expect(await within(main).findByText('Work')).toBeDefined();
    });
  });

  describe('on Upcoming', () => {
    it('lists every day from today, each adding tasks for that day', async () => {
      subject('/upcoming');

      const tomorrow = await screen.findByRole('region', { name: '2 Jan · Tomorrow · Saturday' });
      await userEvent.click(within(tomorrow).getByRole('button', { name: 'Add task' }));
      await userEvent.type(
        within(tomorrow).getByRole('textbox', { name: 'New task' }),
        'Pack{Enter}',
      );

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Pack', priority: 3, doDate: on('2027-01-02') }]);
      });
    });

    it('marks days with tasks on the week strip, and selects the day clicked', async () => {
      api.tasks = [buildTask({ title: 'Book the dentist', doDate: on('2027-01-03') })];
      subject('/upcoming');
      expect(await screen.findByText('Book the dentist')).toBeDefined();

      const sunday = screen.getByRole('button', { name: /3 January/ });
      await userEvent.click(sunday);

      expect(sunday.getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: /1 January/ }).getAttribute('aria-pressed')).toBe(
        'false',
      );
    });

    it('goes to a day past the usual 60, from the month', async () => {
      subject('/upcoming');
      await screen.findByRole('region', { name: '2 Jan · Tomorrow · Saturday' });

      await userEvent.click(screen.getByRole('button', { name: 'Go to Day, January 2027' }));
      const dialog = screen.getByRole('dialog', { name: 'Go to Day' });
      fireEvent.change(within(dialog).getByLabelText('Day'), { target: { value: '2027-06-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Go' }));

      expect(await screen.findByRole('region', { name: /^15 Jun/ })).toBeDefined();
      expect(screen.getByRole('button', { name: /15 June/ }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(screen.getByRole('button', { name: 'Go to Day, June 2027' })).toBeDefined();
    });
  });

  describe('on the Inbox', () => {
    it('lists its tasks with their sub-tasks beneath them', async () => {
      const parent = buildTask({ title: 'Plan the offsite', categoryId: inbox.id });
      const child = buildTask({
        title: 'Book a venue',
        categoryId: inbox.id,
        parentTaskId: parent.id,
      });
      api.tasks = [parent, child, buildTask({ title: 'Elsewhere', categoryId: work.id })];

      subject('/inbox');

      expect(await screen.findByText('Plan the offsite')).toBeDefined();
      expect(screen.getByLabelText('1 open sub-tasks')).toBeDefined();
      expect(screen.getByText('Book a venue')).toBeDefined();
      expect(screen.queryByText('Elsewhere')).toBeNull();
    });
  });

  /** Opens quick add from the "Add task" row at the foot of the list. */
  const openQuickAdd = async () => {
    await userEvent.click(
      await within(screen.getByRole('main')).findByRole('button', { name: 'Add task' }),
    );
    return screen.getByRole('textbox', { name: 'New task' });
  };

  describe('adding a task', () => {
    it('adds what the text says, and clears the line for the next one', async () => {
      subject('/inbox');
      const input = await openQuickAdd();

      await userEvent.type(input, 'Buy milk #Work !!1');
      const chips = screen.getByRole('group', { name: 'What the task will get' });
      expect(within(chips).getByRole('combobox', { name: 'Category' })).toHaveProperty(
        'value',
        work.id,
      );
      expect(within(chips).getByText('Priority 1')).toBeDefined();
      await userEvent.keyboard('{Enter}');

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Buy milk', priority: 1, categoryId: work.id }]);
      });
      await waitFor(() => {
        expect(input).toHaveProperty('value', '');
      });
    });

    it('finishes a category from its suggestion', async () => {
      subject('/inbox');
      const input = await openQuickAdd();

      await userEvent.type(input, 'Call Sam #w');
      const suggestions = screen.getByRole('listbox', { name: 'Suggestions' });
      expect(within(suggestions).getByRole('option', { name: 'Work' })).toBeDefined();
      await userEvent.keyboard('{Enter}');

      expect(input).toHaveProperty('value', 'Call Sam #Work ');
      expect(screen.queryByRole('listbox', { name: 'Suggestions' })).toBeNull();
    });

    it('takes the category chosen on its chip over the one in the text', async () => {
      subject('/inbox');
      const input = await openQuickAdd();
      await userEvent.type(input, 'Call #Work');

      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), inbox.id);
      await userEvent.click(
        within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
      );

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Call', priority: 3 }]);
      });
    });

    it('gives the task the do date picked on its chip', async () => {
      subject('/inbox');
      const input = await openQuickAdd();
      await userEvent.type(input, 'Water the plants');

      await userEvent.click(screen.getByRole('button', { name: 'Do date' }));
      const picker = screen.getByRole('dialog', { name: 'Do Date' });
      await userEvent.click(within(picker).getByRole('button', { name: /^Tomorrow/ }));
      await userEvent.click(within(picker).getByRole('button', { name: 'Done' }));
      await userEvent.click(
        within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
      );

      await waitFor(() => {
        expect(api.created).toEqual([
          { title: 'Water the plants', priority: 3, doDate: on('2027-01-02') },
        ]);
      });
    });

    it('adds a description from More options', async () => {
      subject('/inbox');
      const input = await openQuickAdd();
      await userEvent.type(input, 'Buy milk');

      await userEvent.click(screen.getByRole('button', { name: 'More options' }));
      await userEvent.click(screen.getByRole('menuitem', { name: 'Description' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'Oat, not soy');
      await userEvent.click(
        within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
      );

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Buy milk', priority: 3, notes: 'Oat, not soy' }]);
      });
    });

    describe('with reminders from More options', () => {
      const addReminder = async () => {
        await userEvent.click(screen.getByRole('button', { name: 'More options' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Reminders' }));
        return screen.getByRole('dialog', { name: 'Reminders' });
      };

      it('adds them once the task is saved', async () => {
        subject('/inbox');
        const input = await openQuickAdd();
        await userEvent.type(input, 'Buy milk');

        await userEvent.click(
          within(await addReminder()).getByRole('button', { name: /^Tomorrow/ }),
        );
        expect(screen.getByText('Tomorrow 9:00 am')).toBeDefined();
        expect(api.createdAlarms).toEqual([]);
        await userEvent.click(
          within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
        );

        await waitFor(() => {
          expect(api.createdAlarms).toEqual([
            {
              kind: 'absolute',
              at: { kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' },
              isPriority: false,
            },
          ]);
        });
        expect(api.created.map(({ title }) => title)).toEqual(['Buy milk']);
      });

      it('takes Return in the date field as the reminder, not the task', async () => {
        subject('/inbox');
        const input = await openQuickAdd();
        await userEvent.type(input, 'Buy milk');
        const sheet = await addReminder();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Add a date and time' }));
        const field = within(sheet).getByLabelText('Date and time');
        fireEvent.change(field, { target: { value: '2027-01-05T07:45' } });
        fireEvent.submit(field.closest('form') ?? field);

        expect(await screen.findByRole('button', { name: /^Remove “.*7:45 am”$/ })).toBeDefined();
        expect(api.created).toEqual([]);
      });

      it('says so when a reminder fails after the task is added', async () => {
        api.alarmsFail = true;
        subject('/inbox');
        const input = await openQuickAdd();
        await userEvent.type(input, 'Buy milk');
        await userEvent.click(
          within(await addReminder()).getByRole('button', { name: /^Tomorrow/ }),
        );

        await userEvent.click(
          within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
        );

        expect(
          await screen.findByText('The task was added, but not all of its reminders.'),
        ).toBeDefined();
        expect(api.created).toHaveLength(1);
      });

      it('drops one whose chip is removed', async () => {
        subject('/inbox');
        const input = await openQuickAdd();
        await userEvent.type(input, 'Buy milk');
        await userEvent.click(
          within(await addReminder()).getByRole('button', { name: /^Tomorrow/ }),
        );

        await userEvent.click(screen.getByRole('button', { name: 'Remove “Tomorrow 9:00 am”' }));
        await userEvent.click(
          within(screen.getByRole('main')).getByRole('button', { name: 'Add task' }),
        );

        await waitFor(() => {
          expect(api.created).toHaveLength(1);
        });
        expect(api.createdAlarms).toEqual([]);
      });
    });

    it('gives a task added on Today today’s date', async () => {
      subject('/today');

      await userEvent.type(await openQuickAdd(), 'Water the plants{Enter}');

      await waitFor(() => {
        expect(api.created).toEqual([
          { title: 'Water the plants', priority: 3, doDate: on(TODAY) },
        ]);
      });
    });

    it('gives a task added in a category that category', async () => {
      subject(`/categories/${work.id}`);

      await userEvent.type(await openQuickAdd(), 'Review pull requests{Enter}');

      await waitFor(() => {
        expect(api.created).toEqual([
          { title: 'Review pull requests', priority: 3, categoryId: work.id },
        ]);
      });
    });
  });

  describe('with a task in the Inbox', () => {
    let task: Task;

    beforeEach(() => {
      task = buildTask({ title: 'Renew the passport', categoryId: inbox.id });
      api.tasks = [task];
    });

    it('completes it, then offers to reopen it', async () => {
      subject('/inbox');

      await userEvent.click(
        await screen.findByRole('button', { name: 'Complete “Renew the passport”' }),
      );

      await waitFor(() => {
        expect(screen.queryByText('Renew the passport')).toBeNull();
      });
      expect(api.completed).toEqual([task.id]);
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(api.reopened).toEqual([task.id]);
    });

    const openDetail = async () => {
      await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
      return screen.findByRole('complementary', { name: 'Task' });
    };

    it('saves a new title once it’s done with, and nothing for an untouched field', async () => {
      subject('/inbox');
      const detail = await openDetail();

      const title = await within(detail).findByRole('textbox', { name: 'Title' });
      await userEvent.clear(title);
      await userEvent.type(title, 'Renew both passports{Enter}');
      await userEvent.click(within(detail).getByRole('textbox', { name: 'Description' }));
      await userEvent.tab();

      await waitFor(() => {
        expect(api.patches).toEqual([{ title: 'Renew both passports' }]);
      });
      expect(
        await within(screen.getByRole('main')).findByText('Renew both passports'),
      ).toBeDefined();
    });

    it('saves a description typed just before closing', async () => {
      subject('/inbox');
      const detail = await openDetail();

      await userEvent.type(
        await within(detail).findByRole('textbox', { name: 'Description' }),
        'Both of them',
      );
      await userEvent.keyboard('{Escape}');

      await waitFor(() => {
        expect(api.patches).toEqual([{ notes: 'Both of them' }]);
      });
    });

    it('changes the priority at once', async () => {
      subject('/inbox');
      const detail = await openDetail();

      await userEvent.click(await within(detail).findByRole('button', { name: 'Priority' }));
      await userEvent.click(screen.getByRole('menuitemradio', { name: 'Priority 2' }));

      await waitFor(() => {
        expect(api.patches).toEqual([{ priority: 2 }]);
      });
    });

    it('adds a deadline from its chip', async () => {
      subject('/inbox');
      const detail = await openDetail();

      await userEvent.click(await within(detail).findByRole('button', { name: 'Deadline' }));
      const picker = screen.getByRole('dialog', { name: 'Deadline' });
      await userEvent.click(within(picker).getByRole('button', { name: /^Next Week/ }));

      await waitFor(() => {
        expect(api.patches).toEqual([{ deadline: on('2027-01-04') }]);
      });
    });

    it('counts its sub-tasks done, and adds another', async () => {
      const done = buildTask({
        title: 'Find the old one',
        parentTaskId: task.id,
        completedAt: '2026-12-30T00:00:00Z',
      });
      api.completedTasks = [done];
      api.tasks = [task, buildTask({ title: 'Book the photo', parentTaskId: task.id })];
      subject('/inbox');
      const detail = await openDetail();

      const subTasks = within(detail).getByRole('region', { name: 'Sub-tasks' });
      expect(await within(subTasks).findByText('1/2')).toBeDefined();
      await userEvent.click(within(subTasks).getByRole('button', { name: 'Add Sub-task' }));
      await userEvent.type(
        within(subTasks).getByRole('textbox', { name: 'New task' }),
        'Fill in the form{Enter}',
      );

      await waitFor(() => {
        expect(api.created).toEqual([
          { title: 'Fill in the form', priority: 3, parentTaskId: task.id },
        ]);
      });
      expect(within(subTasks).queryByRole('combobox', { name: 'Category' })).toBeNull();
    });

    it('leads back to the parent from a sub-task', async () => {
      const subTask = buildTask({ title: 'Book the photo', parentTaskId: task.id });
      api.tasks = [task, subTask];
      subject(`/inbox?task=${subTask.id}`);

      await userEvent.click(
        await screen.findByRole('link', { name: 'Sub-task of Renew the passport' }),
      );

      const detail = screen.getByRole('complementary', { name: 'Task' });
      expect(await within(detail).findByDisplayValue('Renew the passport')).toBeDefined();
    });

    describe('once deleted', () => {
      const deleteIt = async () => {
        await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Delete Task' }));
        await userEvent.click(
          within(screen.getByRole('dialog', { name: 'Delete this task?' })).getByRole('button', {
            name: 'Delete Task',
          }),
        );
      };

      it('hides it at once, then sends the delete when Undo has gone', async () => {
        subject('/inbox');

        await deleteIt();

        expect(screen.queryByText('Renew the passport')).toBeNull();
        expect(api.deleted).toEqual([]);
        await waitFor(() => {
          expect(api.deleted).toEqual([task.id]);
        });
      });

      it('puts it back on Undo, and never sends the delete', async () => {
        subject('/inbox');
        await deleteIt();

        await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

        expect(await screen.findByText('Renew the passport')).toBeDefined();
        await new Promise((resolve) => setTimeout(resolve, UNDO_WINDOW_MS * 2));
        expect(api.deleted).toEqual([]);
      });
    });
  });

  describe('reminders on a task', () => {
    let task: Task;
    let home: Place;

    beforeEach(() => {
      home = buildPlace({ name: 'Home', radiusM: 200 });
      api.placeList = [home];
      task = buildTask({ title: 'Renew the passport', categoryId: inbox.id });
      api.tasks = [task];
    });

    const openDetail = async () => {
      await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
      return screen.findByRole('complementary', { name: 'Task' });
    };

    const openSheet = async () => {
      const detail = await openDetail();
      await userEvent.click(await within(detail).findByRole('button', { name: 'Reminders' }));
      return screen.getByRole('dialog', { name: 'Reminders' });
    };

    describe('with reminders set', () => {
      beforeEach(() => {
        task.alarms = [
          { ...alarmBase({ taskId: task.id }), kind: 'relative', anchor: 'do', offsetMinutes: -30 },
          {
            ...alarmBase({ taskId: task.id, isPriority: true }),
            kind: 'location',
            placeId: home.id,
            trigger: 'leave',
          },
        ];
      });

      it('lists them, saying why one is off', async () => {
        subject('/inbox');
        const detail = await openDetail();

        expect(await within(detail).findByText('30 min before the do date')).toBeDefined();
        expect(within(detail).getByText('Off until the task has a do date')).toBeDefined();
        expect(await within(detail).findByText('Leaving Home')).toBeDefined();
        expect(within(detail).getByText('Priority')).toBeDefined();
        expect(within(detail).getByRole('button', { name: 'Add Reminder' })).toBeDefined();
      });

      it('deletes one, and Undo adds it back', async () => {
        subject('/inbox');
        const detail = await openDetail();
        await within(detail).findByText('Leaving Home');

        await userEvent.click(
          within(detail).getAllByRole('button', { name: 'Delete Reminder' })[1] ?? detail,
        );

        await waitFor(() => {
          expect(within(detail).queryByText('Leaving Home')).toBeNull();
        });
        expect(api.deletedAlarms).toEqual([task.alarms[1]?.id]);
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => {
          expect(api.createdAlarms).toEqual([
            { kind: 'location', placeId: home.id, trigger: 'leave', isPriority: true },
          ]);
        });
      });
    });

    it('adds a suggested time', async () => {
      subject('/inbox');
      const sheet = await openSheet();

      await userEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }));

      await waitFor(() => {
        expect(api.createdAlarms).toEqual([
          {
            kind: 'absolute',
            at: { kind: 'floatingDateTime', date: '2027-01-02', time: '09:00' },
            isPriority: false,
          },
        ]);
      });
      expect(screen.queryByRole('dialog', { name: 'Reminders' })).toBeNull();
    });

    it('adds a chosen date and time as a priority reminder', async () => {
      subject('/inbox');
      const sheet = await openSheet();

      await userEvent.click(within(sheet).getByRole('switch'));
      await userEvent.click(within(sheet).getByRole('button', { name: 'Add a date and time' }));
      fireEvent.change(within(sheet).getByLabelText('Date and time'), {
        target: { value: '2027-01-05T07:45' },
      });
      await userEvent.click(within(sheet).getByRole('button', { name: 'Add Reminder' }));

      await waitFor(() => {
        expect(api.createdAlarms).toEqual([
          {
            kind: 'absolute',
            at: { kind: 'floatingDateTime', date: '2027-01-05', time: '07:45' },
            isPriority: true,
          },
        ]);
      });
    });

    describe('without a do date', () => {
      it('asks for one before offering times before the task', async () => {
        subject('/inbox');
        const sheet = await openSheet();

        expect(within(sheet).getByRole('button', { name: 'Add before the task' })).toHaveProperty(
          'disabled',
          true,
        );
        expect(within(sheet).getByText('Add a do date to the task first.')).toBeDefined();
      });
    });

    describe('with a do date', () => {
      beforeEach(() => {
        task.doDate = on('2027-01-03');
      });

      it('adds a reminder before it', async () => {
        subject('/inbox');
        const sheet = await openSheet();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Add before the task' }));
        await userEvent.click(
          within(sheet).getByRole('button', { name: '30 min before the do date' }),
        );

        await waitFor(() => {
          expect(api.createdAlarms).toEqual([
            { kind: 'relative', anchor: 'do', offsetMinutes: -30, isPriority: false },
          ]);
        });
      });
    });

    describe('at a place', () => {
      const openPicker = async () => {
        const detail = await openDetail();
        await userEvent.click(await within(detail).findByRole('button', { name: 'Location' }));
        return screen.getByRole('dialog', { name: 'Location Reminders' });
      };

      it('saves where the browser is as a new place', async () => {
        here = { latitude: -37.81, longitude: 144.96 };
        subject('/inbox');
        const picker = await openPicker();

        const current = await within(picker).findByRole('radio', { name: /Current Location/ });
        await waitFor(() => {
          expect(current).toHaveProperty('disabled', false);
        });
        await userEvent.click(current);
        const name = within(picker).getByRole('textbox', { name: 'Place name' });
        await userEvent.clear(name);
        await userEvent.type(name, 'Office');
        await userEvent.click(within(picker).getByRole('radio', { name: 'Leaving' }));
        await userEvent.click(within(picker).getByRole('button', { name: 'Save' }));

        await waitFor(() => {
          expect(api.createdAlarms).toHaveLength(1);
        });
        expect(api.createdPlaces).toEqual([
          { name: 'Office', latitude: -37.81, longitude: 144.96, radiusM: 150 },
        ]);
        expect(api.createdAlarms[0]).toMatchObject({ kind: 'location', trigger: 'leave' });
      });

      it('says so when the browser won’t say where it is', async () => {
        subject('/inbox');
        const picker = await openPicker();

        expect(await within(picker).findByText('Location isn’t available')).toBeDefined();
        expect(within(picker).getByRole('radio', { name: /Current Location/ })).toHaveProperty(
          'disabled',
          true,
        );
      });

      it('uses a saved place as it is', async () => {
        subject('/inbox');
        const picker = await openPicker();

        await userEvent.click(await within(picker).findByRole('radio', { name: /Home/ }));
        expect(within(picker).getByText('200 m')).toBeDefined();
        await userEvent.click(within(picker).getByRole('button', { name: 'Save' }));

        await waitFor(() => {
          expect(api.createdAlarms).toEqual([
            { kind: 'location', placeId: home.id, trigger: 'arrive', isPriority: false },
          ]);
        });
        expect(api.placePatches).toEqual([]);
      });
    });
  });

  describe('from a task’s menu', () => {
    let task: Task;

    beforeEach(() => {
      task = buildTask({ title: 'Renew the passport', categoryId: inbox.id });
      api.tasks = [task];
    });

    const openMenu = async () => {
      await userEvent.click(
        await screen.findByRole('button', { name: 'Actions for “Renew the passport”' }),
      );
      return screen.getByRole('menu', { name: 'Actions for “Renew the passport”' });
    };

    it('ticks the current priority and changes it', async () => {
      subject('/inbox');

      const menu = await openMenu();
      expect(
        within(menu)
          .getByRole('menuitemradio', { name: 'Priority 3' })
          .getAttribute('aria-checked'),
      ).toBe('true');
      await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Priority 1' }));

      await waitFor(() => {
        expect(api.patches).toEqual([{ priority: 1 }]);
      });
    });

    it('moves the task to the category picked', async () => {
      subject('/inbox');

      await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Move To…' }));
      await userEvent.click(
        within(screen.getByRole('dialog', { name: 'Move To' })).getByRole('button', {
          name: 'Work',
        }),
      );

      await waitFor(() => {
        expect(api.patches).toEqual([{ categoryId: work.id }]);
      });
    });

    it('schedules the task', async () => {
      subject('/inbox');

      await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Schedule' }));
      await userEvent.click(
        within(screen.getByRole('dialog', { name: 'Do Date' })).getByRole('button', {
          name: /^Today/,
        }),
      );

      await waitFor(() => {
        expect(api.patches).toEqual([{ doDate: on(TODAY) }]);
      });
    });

    it('opens on a right-click, and deletes from there', async () => {
      subject('/inbox');

      await userEvent.pointer({
        keys: '[MouseRight]',
        target: await screen.findByText('Renew the passport'),
      });
      await userEvent.click(screen.getByRole('menuitem', { name: 'Delete Task' }));

      expect(screen.queryByText('Renew the passport')).toBeNull();
      expect(screen.getByText('Task deleted')).toBeDefined();
    });

    it('copies the task’s reminders with it', async () => {
      task.alarms = [
        { ...alarmBase({ taskId: task.id }), kind: 'relative', anchor: 'do', offsetMinutes: 0 },
      ];
      subject('/inbox');

      await userEvent.click(
        within(await openMenu()).getByRole('menuitem', { name: 'Duplicate Task' }),
      );

      await waitFor(() => {
        expect(api.createdAlarms).toEqual([
          { kind: 'relative', anchor: 'do', offsetMinutes: 0, isPriority: false },
        ]);
      });
    });

    it('duplicates the task with its open sub-tasks under the copy', async () => {
      const subTask = buildTask({
        title: 'Book the photo',
        categoryId: inbox.id,
        parentTaskId: task.id,
      });
      api.tasks = [task, subTask];
      subject('/inbox');

      await userEvent.click(
        within(await openMenu()).getByRole('menuitem', { name: 'Duplicate Task' }),
      );

      await waitFor(() => {
        expect(api.created.map(({ title }) => title)).toEqual([
          'Renew the passport',
          'Book the photo',
        ]);
      });
      const copy = api.tasks.find(
        (candidate) => candidate.title === 'Renew the passport' && candidate.id !== task.id,
      );
      expect(api.created[1]?.parentTaskId).toBe(copy?.id);
    });
  });

  describe('completing a task with open sub-tasks', () => {
    let parent: Task;
    let subTask: Task;

    beforeEach(() => {
      parent = buildTask({ title: 'Plan the offsite', categoryId: inbox.id });
      subTask = buildTask({
        title: 'Book a venue',
        categoryId: inbox.id,
        parentTaskId: parent.id,
      });
      api.tasks = [parent, subTask];
    });

    const answer = async (choice: string) => {
      await userEvent.click(
        await screen.findByRole('button', { name: 'Complete “Plan the offsite”' }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Complete its sub-task too?' });
      await userEvent.click(within(dialog).getByRole('button', { name: choice }));
    };

    it('completes them all, and Undo reopens them all', async () => {
      subject('/inbox');

      await answer('Complete All');

      await waitFor(() => {
        expect(api.completed).toEqual([`${parent.id} and its sub-tasks`]);
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(api.reopened).toEqual([parent.id, subTask.id]);
    });

    it('completes only the parent when asked', async () => {
      subject('/inbox');

      await answer('Only This Task');

      await waitFor(() => {
        expect(api.completed).toEqual([parent.id]);
      });
    });
  });

  describe('picking several tasks', () => {
    let tasks: Array<Task>;

    beforeEach(() => {
      tasks = ['Buy milk', 'Call Sam', 'Fix the gate'].map((title) =>
        buildTask({ title, categoryId: inbox.id }),
      );
      api.tasks = tasks;
    });

    const clickTitle = async (title: string, modifier?: string) => {
      const link = await screen.findByRole('link', { name: title });
      if (modifier === undefined) {
        await userEvent.click(link);
        return;
      }
      // One session, so the key held down is still down for the click.
      const user = userEvent.setup();
      await user.keyboard(`{${modifier}>}`);
      await user.click(link);
      await user.keyboard(`{/${modifier}}`);
    };

    it('picks with Command-click, and changes them all from the bar', async () => {
      subject('/inbox');

      await clickTitle('Buy milk');
      await clickTitle('Fix the gate', 'Meta');
      const bar = screen.getByRole('toolbar', { name: 'Selected tasks' });
      expect(within(bar).getByText('2 selected')).toBeDefined();
      expect(screen.queryByRole('complementary', { name: 'Task' })).toBeNull();

      await userEvent.click(within(bar).getByRole('button', { name: 'Priority' }));
      await userEvent.click(
        within(screen.getByRole('dialog', { name: 'Priority' })).getByRole('button', {
          name: 'Priority 1',
        }),
      );

      await waitFor(() => {
        expect(api.patches).toEqual([{ priority: 1 }, { priority: 1 }]);
      });
      expect(screen.queryByRole('toolbar', { name: 'Selected tasks' })).toBeNull();
    });

    it('picks a range with Shift-click, and deletes it after asking', async () => {
      subject('/inbox');

      await clickTitle('Buy milk');
      await clickTitle('Fix the gate', 'Shift');
      expect(screen.getByText('3 selected')).toBeDefined();
      await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await userEvent.click(
        within(screen.getByRole('dialog', { name: 'Delete 3 tasks?' })).getByRole('button', {
          name: 'Delete',
        }),
      );

      expect(screen.queryByText('Call Sam')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByText('Call Sam')).toBeDefined();
    });
  });

  describe('dragging a task', () => {
    let tasks: Array<Task>;

    beforeEach(() => {
      // In the server's order: by priority, then position.
      tasks = [
        buildTask({ title: 'Pay the rates', categoryId: inbox.id, position: 'a0', priority: 1 }),
        buildTask({ title: 'Buy milk', categoryId: inbox.id, position: 'a0' }),
        buildTask({ title: 'Call Sam', categoryId: inbox.id, position: 'a1' }),
        buildTask({ title: 'Fix the gate', categoryId: inbox.id, position: 'a2' }),
      ];
      api.tasks = tasks;
    });

    /** jsdom lays nothing out, so each row gets a 40-pixel slot in list order. */
    const layOut = () => {
      const rows = [...document.querySelectorAll<HTMLElement>('main li[data-task-id]')];
      rows.forEach((row, index) => {
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
          top: index * 40,
          height: 40,
        } as DOMRect);
      });
      return rows;
    };
    const rowOf = (title: string) => screen.getByText(title).closest('li') ?? document.body;
    const dragOver = (row: HTMLElement, clientY: number) =>
      fireEvent(row, new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY }));

    it('moves the task to where it’s dropped among its group', async () => {
      subject('/inbox');
      await screen.findByText('Fix the gate');
      layOut();

      fireEvent.dragStart(rowOf('Fix the gate'), {
        dataTransfer: { setData: () => undefined, effectAllowed: 'all' },
      });
      // Between Buy milk and Call Sam, which are the second and third rows after Pay the rates.
      dragOver(rowOf('Call Sam'), 75);
      fireEvent(rowOf('Call Sam'), new MouseEvent('drop', { bubbles: true, cancelable: true }));

      await waitFor(() => {
        expect(api.patches).toHaveLength(1);
      });
      const position = api.patches[0]?.position ?? '';
      expect(position > 'a0' && position < 'a1').toBe(true);
    });

    it('refuses a drop among another priority’s tasks', async () => {
      subject('/inbox');
      await screen.findByText('Fix the gate');
      layOut();

      fireEvent.dragStart(rowOf('Fix the gate'), {
        dataTransfer: { setData: () => undefined, effectAllowed: 'all' },
      });
      const allowed = dragOver(rowOf('Pay the rates'), 5);
      fireEvent(
        rowOf('Pay the rates'),
        new MouseEvent('drop', { bubbles: true, cancelable: true }),
      );

      // An event whose default wasn't prevented tells the browser it can't land there.
      expect(allowed).toBe(true);
      expect(api.patches).toEqual([]);
    });

    describe('onto a category in the sidebar', () => {
      const dropOn = async (categoryName: string) => {
        const target = (
          await within(screen.getByRole('navigation', { name: 'Lists' })).findByText(categoryName)
        ).closest('li');
        if (target === null) {
          throw new Error(`${categoryName} isn’t in the sidebar.`);
        }
        const dataTransfer = new FakeDataTransfer();
        fireEvent.dragStart(rowOf('Fix the gate'), { dataTransfer });
        const allowed = fireEvent.dragOver(target, { dataTransfer });
        fireEvent.drop(target, { dataTransfer });
        return allowed;
      };

      it('moves the task into the category', async () => {
        subject('/inbox');
        await screen.findByText('Fix the gate');

        await dropOn('Work');

        await waitFor(() => {
          expect(screen.queryByText('Fix the gate')).toBeNull();
        });
        expect(api.patches).toEqual([{ categoryId: work.id }]);
      });

      it('leaves a task dropped on the category it’s already in', async () => {
        api.tasks = [buildTask({ title: 'Fix the gate', categoryId: work.id })];
        subject(`/categories/${work.id}`);
        await screen.findByText('Fix the gate');

        await dropOn('Work');

        expect(api.patches).toEqual([]);
      });
    });
  });

  describe('searching', () => {
    beforeEach(() => {
      api.tasks = [
        buildTask({ title: 'Buy milk', categoryId: inbox.id }),
        buildTask({ title: 'Call Sam', notes: 'Ask about the milk run', categoryId: work.id }),
        buildTask({ title: 'Water the plants', categoryId: inbox.id }),
      ];
    });

    const field = () => screen.getByRole('searchbox', { name: 'Search tasks and notes' });

    it('lists the open tasks whose title or notes match, with their category', async () => {
      subject('/inbox');
      await screen.findByText('Water the plants');

      await userEvent.type(field(), 'milk');

      const main = screen.getByRole('main');
      expect(within(main).getByRole('heading', { name: 'Search' })).toBeDefined();
      expect(await within(main).findByText('Buy milk')).toBeDefined();
      expect(within(main).getByText('Call Sam')).toBeDefined();
      expect(within(main).queryByText('Water the plants')).toBeNull();
    });

    it('says when nothing matches', async () => {
      subject('/inbox');

      await userEvent.type(field(), 'rent');

      expect(await screen.findByText('No open tasks match “rent”.')).toBeDefined();
    });

    it('goes back to the list it started from on Escape', async () => {
      subject('/inbox');
      await screen.findByText('Water the plants');
      await userEvent.type(field(), 'milk');

      await userEvent.keyboard('{Escape}');

      expect(
        await within(screen.getByRole('main')).findByRole('heading', { name: 'Inbox' }),
      ).toBeDefined();
      expect(field()).toHaveProperty('value', '');
    });

    it('puts the cursor in the field on F or /', async () => {
      subject('/inbox');
      await screen.findByText('Water the plants');

      await userEvent.keyboard('f');
      expect(document.activeElement).toBe(field());
      expect(field()).toHaveProperty('value', '');

      await userEvent.click(document.body);
      await userEvent.keyboard('/');
      expect(document.activeElement).toBe(field());
    });
  });

  describe('keyboard shortcuts', () => {
    beforeEach(() => {
      api.tasks = ['Buy milk', 'Call Sam'].map((title) =>
        buildTask({ title, categoryId: inbox.id }),
      );
    });

    it('steps through the list with J, opening each task', async () => {
      subject('/inbox');
      await screen.findByText('Buy milk');

      await userEvent.keyboard('jj');

      const detail = await screen.findByRole('complementary', { name: 'Task' });
      expect(await within(detail).findByDisplayValue('Call Sam')).toBeDefined();
    });

    it('completes the task the keys are on with E', async () => {
      subject('/inbox');
      await screen.findByText('Buy milk');

      await userEvent.keyboard('j');
      const detail = await screen.findByRole('complementary', { name: 'Task' });
      await within(detail).findByRole('textbox', { name: 'Title' });
      const picked = api.tasks.find(
        (task) => within(detail).queryByDisplayValue(task.title) !== null,
      );
      await userEvent.click(document.body);
      await userEvent.keyboard('e');

      await waitFor(() => {
        expect(api.completed).toEqual([picked?.id]);
      });
    });

    it('goes to a list with G then its letter', async () => {
      subject('/inbox');
      await screen.findByText('Buy milk');

      await userEvent.keyboard('gt');

      expect(await screen.findByRole('heading', { name: 'Today', level: 1 })).toBeDefined();
    });

    it('lists the shortcuts on ?', async () => {
      subject('/inbox');
      await screen.findByText('Buy milk');

      await userEvent.keyboard('?');

      expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeDefined();
    });

    it('leaves keys typed into a field alone', async () => {
      subject('/inbox');

      await userEvent.type(await openQuickAdd(), 'jet');

      expect(screen.getByRole('textbox', { name: 'New task' })).toHaveProperty('value', 'jet');
      expect(screen.queryByRole('complementary', { name: 'Task' })).toBeNull();
    });
  });

  describe('in Settings', () => {
    describe('with connected apps', () => {
      beforeEach(() => {
        api.grantList = [
          {
            id: 'g1',
            clientId: 'mem-cli',
            clientName: 'mem CLI',
            scopes: ['tasks:read'],
            createdAt: '2026-12-01T00:00:00Z',
            lastUsedAt: null,
          },
        ];
      });

      it('disconnects one only once confirmed', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
        expect(api.revoked).toEqual([]);
        await userEvent.click(screen.getByRole('button', { name: 'Disconnect mem CLI' }));

        await waitFor(() => {
          expect(screen.queryByText('mem CLI')).toBeNull();
        });
        expect(api.revoked).toEqual(['g1']);
      });
    });

    describe('with passkeys', () => {
      beforeEach(() => {
        api.passkeyList = [
          {
            id: 'k2',
            name: 'Unfamiliar key',
            createdAt: '2026-12-28T00:00:00Z',
            lastUsedAt: null,
          },
          {
            id: 'k1',
            name: 'MacBook',
            createdAt: '2026-06-01T00:00:00Z',
            lastUsedAt: '2026-12-31T22:00:00Z',
          },
        ];
      });

      it('lists them, marking one added in the last fortnight', async () => {
        subject('/settings');

        const section = await screen.findByRole('region', { name: 'Passkeys' });
        const unfamiliar = (await within(section).findByText('Unfamiliar key')).closest('li');
        const macbook = within(section).getByText('MacBook').closest('li');

        expect(unfamiliar === null ? null : within(unfamiliar).queryByText('New')).not.toBeNull();
        expect(macbook === null ? null : within(macbook).queryByText('New')).toBeNull();
        expect(within(section).getByText(/Never used/)).toBeDefined();
      });

      it('offers no way to remove one', async () => {
        subject('/settings');

        const section = await screen.findByRole('region', { name: 'Passkeys' });
        await within(section).findByText('MacBook');

        expect(within(section).queryByRole('button')).toBeNull();
      });
    });

    describe('with a long audit log', () => {
      beforeEach(() => {
        api.auditPages.set('', {
          items: [buildEvent({ details: { method: 'passkey' } })],
          nextCursor: 'page-2',
        });
        api.auditPages.set('page-2', {
          items: [buildEvent({ type: 'grant.revoked' })],
          nextCursor: null,
        });
      });

      it('shows the newest page, then older ones on request', async () => {
        subject('/settings');

        expect(await screen.findByText('Signed in with passkey')).toBeDefined();
        await userEvent.click(screen.getByRole('button', { name: 'Show older' }));

        expect(await screen.findByText('App disconnected')).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
      });
    });

    describe('with saved locations', () => {
      let home: Place;

      beforeEach(() => {
        home = buildPlace({ name: 'Home', address: '1 Main St', radiusM: 1500 });
        api.placeList = [home];
        api.tasks = [
          buildTask({
            alarms: [{ ...alarmBase(), kind: 'location', placeId: home.id, trigger: 'arrive' }],
          }),
        ];
      });

      it('lists each with its address and distance', async () => {
        subject('/settings');

        const section = await screen.findByRole('region', { name: 'Saved Locations' });
        expect(await within(section).findByText('Home')).toBeDefined();
        expect(within(section).getByText('1 Main St')).toBeDefined();
        expect(within(section).getByText('1.5 km')).toBeDefined();
      });

      it('deletes one after saying which reminders go with it', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'Delete Home' }));
        const dialog = screen.getByRole('dialog', { name: 'Delete Home?' });
        expect(within(dialog).getByText('Its 1 reminder will be deleted too.')).toBeDefined();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Location' }));

        await waitFor(() => {
          expect(api.deletedPlaces).toEqual([home.id]);
        });
      });
    });

    describe('with focus profiles', () => {
      let driving: FocusProfile;
      let client: Category;

      beforeEach(() => {
        client = buildCategory({ name: 'Acme', parentId: work.id });
        api.categoryList = [inbox, work, client];
        driving = buildProfile({ name: 'Driving', hiddenCategoryIds: [work.id] });
        api.profiles = [driving];
      });

      it('says what each profile hides', async () => {
        subject('/settings');

        expect(await screen.findByText('Hides Work')).toBeDefined();
      });

      it('creates a profile hiding the ticked categories', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'New profile' }));
        const dialog = screen.getByRole('dialog', { name: 'New profile' });
        await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Evenings');
        await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Work' }));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => {
          expect(api.createdProfiles).toEqual([
            { name: 'Evenings', hiddenCategoryIds: [work.id], notifyOnActivate: false },
          ]);
        });
      });

      it('shows a category inside a hidden one as hidden, and fixed', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
        const acme = within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'Acme' });

        expect(acme).toHaveProperty('checked', true);
        expect(acme).toHaveProperty('disabled', true);
      });

      it('refuses a name another profile has', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'New profile' }));
        await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'driving');

        expect(screen.getByText('Another profile already has this name.')).toBeDefined();
        expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
      });

      it('saves only what was changed', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
        await userEvent.click(screen.getByRole('checkbox', { name: 'Summarise Today' }));
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => {
          expect(api.profilePatches).toEqual([{ notifyOnActivate: true }]);
        });
      });

      it('deletes a profile only once confirmed', async () => {
        subject('/settings');

        await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
        await userEvent.click(screen.getByRole('button', { name: 'Delete Driving' }));

        await waitFor(() => {
          expect(api.deletedProfiles).toEqual([driving.id]);
        });
      });
    });
  });

  describe('the sidebar', () => {
    let reports: Category;

    beforeEach(() => {
      reports = buildCategory({ name: 'Reports', parentId: work.id });
      api.categoryList = [inbox, work, reports];
    });

    it('hides a category’s sub-categories, and remembers it', async () => {
      const { unmount } = subject();
      const nav = screen.getByRole('navigation', { name: 'Lists' });
      await within(nav).findByText('Reports');

      await userEvent.click(within(nav).getByRole('button', { name: 'Hide Sub-categories' }));
      expect(within(nav).queryByText('Reports')).toBeNull();
      unmount();
      subject();

      expect(
        await within(screen.getByRole('navigation', { name: 'Lists' })).findByText('Work'),
      ).toBeDefined();
      expect(screen.queryByText('Reports')).toBeNull();
    });

    it('lists archived categories under a collapsed Archived heading', async () => {
      api.categoryList = [inbox, work, buildCategory({ name: 'Old job', archivedAt: TODAY })];
      subject();
      const nav = screen.getByRole('navigation', { name: 'Lists' });
      await within(nav).findByText('Archived');

      expect(within(nav).queryByText('Old job')).toBeNull();
      await userEvent.click(within(nav).getByRole('button', { name: 'Show Archived' }));
      expect(within(nav).getByRole('link', { name: 'Old job' })).toBeDefined();
    });

    const sidebar = () => screen.getByRole('navigation', { name: 'Lists' });

    const chooseAction = async (category: string, action: string) => {
      await userEvent.click(
        await within(sidebar()).findByRole('button', { name: `Actions for “${category}”` }),
      );
      await userEvent.click(screen.getByRole('menuitem', { name: action }));
    };

    describe('adding a category', () => {
      it('saves the name and parent', async () => {
        subject();
        await within(sidebar()).findByText('Reports');

        await userEvent.click(within(sidebar()).getByRole('button', { name: 'Add Category' }));
        const dialog = screen.getByRole('dialog', { name: 'Add Category' });
        await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Clients');
        await userEvent.selectOptions(within(dialog).getByRole('combobox'), work.id);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        expect(api.createdCategories).toEqual([{ name: 'Clients', parentId: work.id }]);
        expect(await within(sidebar()).findByText('Clients')).toBeDefined();
      });

      it('refuses a name another category has', async () => {
        subject();
        await within(sidebar()).findByText('Reports');

        await userEvent.click(within(sidebar()).getByRole('button', { name: 'Add Category' }));
        const dialog = screen.getByRole('dialog', { name: 'Add Category' });
        await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'work');

        expect(within(dialog).getByText('Another category is already called work.')).toBeDefined();
        expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveProperty(
          'disabled',
          true,
        );
      });

      it('starts a sub-category under the one it was asked from', async () => {
        subject();

        await chooseAction('Work', 'Add Sub-category');

        expect(
          within(screen.getByRole('dialog', { name: 'Add Category' })).getByRole('combobox'),
        ).toHaveProperty('value', work.id);
      });
    });

    it('renames a category', async () => {
      subject();

      await chooseAction('Reports', 'Edit');
      const dialog = screen.getByRole('dialog', { name: 'Edit Category' });
      const name = within(dialog).getByRole('textbox', { name: 'Name' });
      await userEvent.clear(name);
      await userEvent.type(name, 'Quarterly reports');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      expect(api.categoryPatches).toEqual([{ name: 'Quarterly reports' }]);
      expect(await within(sidebar()).findByText('Quarterly reports')).toBeDefined();
    });

    describe('archiving', () => {
      it('moves the category under Archived, and Undo brings it back', async () => {
        subject();

        await chooseAction('Reports', 'Archive');

        await waitFor(() => {
          expect(api.categoryPatches.map((patch) => patch.archivedAt)).toEqual([NOW]);
        });
        expect(screen.getByText('Reports archived')).toBeDefined();
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => {
          expect(api.categoryPatches.map((patch) => patch.archivedAt)).toEqual([NOW, null]);
        });
      });

      it('unarchives from the Archived menu', async () => {
        const old = buildCategory({ name: 'Old job', archivedAt: TODAY });
        api.categoryList = [inbox, work, old];
        subject();
        await userEvent.click(
          await within(sidebar()).findByRole('button', { name: 'Show Archived' }),
        );

        await chooseAction('Old job', 'Unarchive');

        await waitFor(() => {
          expect(api.categoryPatches).toEqual([{ archivedAt: null }]);
        });
      });
    });

    describe('deleting', () => {
      const deleteWork = async () => {
        await chooseAction('Work', 'Delete');
        await userEvent.click(
          within(screen.getByRole('dialog', { name: 'Delete Work?' })).getByRole('button', {
            name: 'Delete Category',
          }),
        );
      };

      beforeEach(() => {
        api.tasks = [buildTask({ title: 'File the expenses', categoryId: work.id })];
      });

      it('says where its tasks and sub-categories go', async () => {
        subject();

        await chooseAction('Work', 'Delete');

        expect(
          screen.getByText('Its task moves to Inbox. Its sub-category moves up a level.'),
        ).toBeDefined();
      });

      it('hides it at once, then sends the delete when Undo has gone', async () => {
        subject();

        await deleteWork();

        expect(within(sidebar()).queryByText('Work')).toBeNull();
        expect(api.deletedCategories).toEqual([]);
        await waitFor(() => {
          expect(api.deletedCategories).toEqual([work.id]);
        });
      });

      it('puts it back on Undo, and never sends the delete', async () => {
        subject();
        await deleteWork();

        await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

        expect(await within(sidebar()).findByText('Work')).toBeDefined();
        await new Promise((resolve) => setTimeout(resolve, UNDO_WINDOW_MS * 2));
        expect(api.deletedCategories).toEqual([]);
      });
    });

    it('moves a dragged category out from under its parent', async () => {
      subject();
      const reportsItem = (await within(sidebar()).findByText('Reports')).closest('li');
      const list = reportsItem?.closest('ul');
      if (reportsItem === null || list === null || list === undefined) {
        throw new Error('The category list is missing.');
      }
      list.querySelectorAll<HTMLElement>('li[data-category-id]').forEach((item, index) => {
        item.getBoundingClientRect = () => DOMRect.fromRect({ y: index * 40, height: 40 });
      });

      fireEvent.dragStart(reportsItem, {
        clientX: 100,
        dataTransfer: { setData: () => undefined, effectAllowed: 'all' },
      });
      // Below Work, and two indents left of where the drag started.
      fireEvent(
        list,
        new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 64, clientY: 400 }),
      );
      fireEvent(list, new MouseEvent('drop', { bubbles: true, cancelable: true }));

      await waitFor(() => {
        expect(api.categoryPatches.map((patch) => patch.parentId)).toEqual([null]);
      });
    });

    it('adds a task to the open category from Add task', async () => {
      subject(`/categories/${work.id}`);

      await userEvent.click(
        within(screen.getByRole('navigation', { name: 'Lists' })).getByRole('button', {
          name: 'Add task',
        }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Add task' });
      await userEvent.type(
        within(dialog).getByRole('textbox', { name: 'New task' }),
        'Book the room{Enter}',
      );

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Book the room', priority: 3, categoryId: work.id }]);
      });
    });
  });

  describe('rows', () => {
    it('colour a late do date and name a sub-task’s parent', async () => {
      const parent = buildTask({ title: 'Plan the offsite', categoryId: work.id });
      const child = buildTask({
        title: 'Draft the agenda',
        categoryId: work.id,
        parentTaskId: parent.id,
        doDate: on('2026-12-31'),
      });
      api.tasks = [parent, child];
      api.todayList = { date: TODAY, tasks: [{ ...child, overdue: true }] };

      subject();

      const main = screen.getByRole('main');
      expect(await within(main).findByText('Plan the offsite')).toBeDefined();
      expect(within(main).getByText('Yesterday').closest('span')?.className).toContain('overdue');
    });
  });

  describe('Appearance', () => {
    it('pins the theme, and hands it back to the system on Automatic', async () => {
      subject('/settings');

      await userEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
      expect(document.documentElement.dataset.theme).toBe('dark');
      await userEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
      expect(document.documentElement.dataset.theme).toBeUndefined();
    });
  });

  describe('in the sidebar', () => {
    it('opens a category', async () => {
      api.tasks = [buildTask({ title: 'Review pull requests', categoryId: work.id })];
      subject();

      await userEvent.click(await screen.findByRole('link', { name: /Work/ }));

      expect(await screen.findByRole('heading', { name: 'Work' })).toBeDefined();
      expect(screen.getByText('Review pull requests')).toBeDefined();
    });

    it('logs out from Settings, then sends the browser to sign in', async () => {
      subject('/settings');

      await userEvent.click(await screen.findByRole('button', { name: 'Log Out' }));

      expect(api.signOutCalls).toBe(1);
      expect(signIns).toBe(1);
    });
  });

  describe('when the session has ended', () => {
    it('sends the browser to sign in', async () => {
      api.signedOut = true;

      subject();

      await waitFor(() => {
        expect(signIns).toBeGreaterThan(0);
      });
    });
  });

  describe('when the server says something changed', () => {
    it('refreshes the list', async () => {
      subject();
      await screen.findByText('Nothing for today');
      const before = api.todayCalls;

      sockets.at(-1)?.says('42');

      await waitFor(() => {
        expect(api.todayCalls).toBeGreaterThan(before);
      });
    });
  });
});
