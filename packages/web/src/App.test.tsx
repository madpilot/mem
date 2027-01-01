import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { SignedOutError } from './api.js';
import type { Category, MemApi, Task, TodayList } from './api.js';
import { App } from './App.js';
import type { LiveSocket } from './live.js';
import { buildCategory, buildTask } from './test/fixtures.js';

const TZ = 'Australia/Melbourne';
const TODAY = '2027-01-01';
const on = (date: string) => ({ kind: 'floatingDate', date }) as const;

class FakeMemApi implements MemApi {
  categoryList: Array<Category> = [];
  todayList: TodayList = { date: TODAY, tasks: [] };
  tasks: Array<Task> = [];
  signedOut = false;
  todayCalls = 0;
  signOutCalls = 0;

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

  signOut(): Promise<void> {
    this.signOutCalls += 1;
    return Promise.resolve();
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
