import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeferredDeletes } from './deferred-deletes.js';

type Sent = {
  id: string;
  keepalive: boolean;
};

type Settled = {
  id: string;
  error: unknown;
};

const WINDOW_MS = 5000;

describe('DeferredDeletes', () => {
  let sent: Array<Sent>;
  let settled: Array<Settled>;
  let failure: Error | undefined;

  const instance = () =>
    new DeferredDeletes(
      (id, keepalive) => {
        sent.push({ id, keepalive });
        return failure === undefined ? Promise.resolve() : Promise.reject(failure);
      },
      WINDOW_MS,
      (id, error) => {
        settled.push({ id, error });
      },
    );

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    settled = [];
    failure = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('while the window is open', () => {
    it('holds the delete back', async () => {
      const deletes = instance();
      deletes.hold('a');

      await vi.advanceTimersByTimeAsync(WINDOW_MS - 1);

      expect(sent).toEqual([]);
    });

    it('drops the delete on undo', async () => {
      const deletes = instance();
      deletes.hold('a');

      expect(deletes.undo('a')).toBe(true);
      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(sent).toEqual([]);
    });

    it('holds a second delete of the same task only once', async () => {
      const deletes = instance();
      deletes.hold('a');
      deletes.hold('a');

      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(sent).toEqual([{ id: 'a', keepalive: false }]);
    });
  });

  describe('once the window has passed', () => {
    it('sends the delete and reports it settled', async () => {
      const deletes = instance();
      deletes.hold('a');

      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(sent).toEqual([{ id: 'a', keepalive: false }]);
      expect(settled).toEqual([{ id: 'a', error: undefined }]);
    });

    it('can no longer be undone', async () => {
      const deletes = instance();
      deletes.hold('a');
      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(deletes.undo('a')).toBe(false);
    });
  });

  describe('when sending fails', () => {
    beforeEach(() => {
      failure = new Error('offline');
    });

    it('reports the error', async () => {
      const deletes = instance();
      deletes.hold('a');

      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(settled).toEqual([{ id: 'a', error: failure }]);
    });
  });

  describe('when the page closes', () => {
    it('sends every held delete at once, so they outlive the page', async () => {
      const deletes = instance();
      deletes.hold('a');
      deletes.hold('b');

      deletes.flush();
      await vi.advanceTimersByTimeAsync(WINDOW_MS);

      expect(sent).toEqual([
        { id: 'a', keepalive: true },
        { id: 'b', keepalive: true },
      ]);
    });
  });
});
