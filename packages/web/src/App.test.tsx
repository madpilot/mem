import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, SignedOutError } from './api.js';
import type { Category, MemApi, NewTask, Task, TaskPatch, TodayList } from './api.js';
import { App } from './App.js';
import type { LiveSocket } from './live.js';
import { buildCategory, buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';
const TODAY = '2027-01-01';
const on = (date: string) => ({ kind: 'floatingDate', date }) as const;
// Short, so a test can wait it out, but long enough for a click to land inside it.
const UNDO_WINDOW_MS = 300;

class FakeMemApi implements MemApi {
  categoryList: Array<Category> = [];
  todayList: TodayList = { date: TODAY, tasks: [] };
  tasks: Array<Task> = [];
  signedOut = false;
  todayCalls = 0;
  signOutCalls = 0;
  inboxId = '';
  created: Array<NewTask> = [];
  patches: Array<TaskPatch> = [];
  completed: Array<string> = [];
  reopened: Array<string> = [];
  deleted: Array<string> = [];

  categories(): Promise<Array<Category>> {
    return this.answer(this.categoryList);
  }

  today(): Promise<TodayList> {
    this.todayCalls += 1;
    return this.answer(this.todayList);
  }

  openTasks(): Promise<Array<Task>> {
    return this.answer(this.tasks);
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
    const { title, priority } = patch;
    this.tasks = this.tasks.map((task) =>
      task.id === id
        ? { ...task, title: title ?? task.title, priority: priority ?? task.priority }
        : task,
    );
    return this.task(id);
  }

  completeTask(id: string): Promise<Task> {
    this.completed.push(id);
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

  signOut(): Promise<void> {
    this.signOutCalls += 1;
    return Promise.resolve();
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
          now: () => new Date(`${TODAY}T01:00:00Z`),
          undoWindowMs: UNDO_WINDOW_MS,
        }}
      />,
    );

  beforeEach(() => {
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

    it('names each task’s category', async () => {
      subject();

      expect(await screen.findByText('#Work')).toBeDefined();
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
      expect(screen.getByText('1 sub-task')).toBeDefined();
      expect(screen.getByText('Book a venue')).toBeDefined();
      expect(screen.queryByText('Elsewhere')).toBeNull();
    });
  });

  describe('adding a task', () => {
    it('adds what the text says, and clears the line for the next one', async () => {
      subject('/inbox');
      const input = await screen.findByRole('textbox', { name: 'New task' });

      await userEvent.type(input, 'Buy milk #Work !!1');
      const chips = screen.getByRole('list', { name: 'What the task will get' });
      expect(within(chips).getByText('Work')).toBeDefined();
      expect(within(chips).getByText('Priority 1')).toBeDefined();
      await userEvent.keyboard('{Enter}');

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Buy milk', priority: 1, categoryId: work.id }]);
      });
      await waitFor(() => {
        expect(input).toHaveProperty('value', '');
      });
    });

    it('keeps a token in the title when its chip is taken off', async () => {
      subject('/inbox');
      const input = await screen.findByRole('textbox', { name: 'New task' });
      await userEvent.type(input, 'Call #Work');

      await userEvent.click(screen.getByRole('button', { name: 'Keep “#Work” in the title' }));
      await userEvent.type(input, '{Enter}');

      await waitFor(() => {
        expect(api.created).toEqual([{ title: 'Call #Work', priority: 3 }]);
      });
    });

    it('gives a task added on Today today’s date', async () => {
      subject('/today');

      await userEvent.type(
        await screen.findByRole('textbox', { name: 'New task' }),
        'Water the plants{Enter}',
      );

      await waitFor(() => {
        expect(api.created).toEqual([
          { title: 'Water the plants', priority: 3, doDate: on(TODAY) },
        ]);
      });
    });

    it('gives a task added in a category that category', async () => {
      subject(`/categories/${work.id}`);

      await userEvent.type(
        await screen.findByRole('textbox', { name: 'New task' }),
        'Review pull requests{Enter}',
      );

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

    it('opens it and saves only what was changed', async () => {
      subject('/inbox');

      await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
      const dialog = await screen.findByRole('dialog', { name: 'Task' });
      const title = await within(dialog).findByRole('textbox', { name: 'Title' });
      await userEvent.clear(title);
      await userEvent.type(title, 'Renew both passports');
      await userEvent.selectOptions(
        within(dialog).getByRole('combobox', { name: 'Priority' }),
        'Priority 2',
      );
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
      expect(api.patches).toEqual([{ title: 'Renew both passports', priority: 2 }]);
      expect(await screen.findByText('Renew both passports')).toBeDefined();
    });

    it('closes without saving when nothing changed', async () => {
      subject('/inbox');

      await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
      expect(api.patches).toEqual([]);
    });

    describe('once deleted', () => {
      const deleteIt = async () => {
        await userEvent.click(await screen.findByRole('link', { name: 'Renew the passport' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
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

  describe('in the sidebar', () => {
    it('opens a category', async () => {
      api.tasks = [buildTask({ title: 'Review pull requests', categoryId: work.id })];
      subject();

      await userEvent.click(await screen.findByRole('link', { name: /Work/ }));

      expect(await screen.findByRole('heading', { name: 'Work' })).toBeDefined();
      expect(screen.getByText('Review pull requests')).toBeDefined();
    });

    it('signs out, then sends the browser to sign in', async () => {
      subject();

      await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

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
      await screen.findByText('Nothing for today.');
      const before = api.todayCalls;

      sockets.at(-1)?.says('42');

      await waitFor(() => {
        expect(api.todayCalls).toBeGreaterThan(before);
      });
    });
  });
});
