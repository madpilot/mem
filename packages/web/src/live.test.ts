import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveUpdates, POLL_INTERVAL_MS } from './live.js';
import type { LiveSocket } from './live.js';

class FakeSocket implements LiveSocket {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  closed = false;

  constructor(readonly url: string) {}

  opens(): void {
    this.onopen?.(new Event('open'));
  }

  says(seq: string): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ seq }) }));
  }

  drops(code = 1006): void {
    this.onclose?.(new CloseEvent('close', { code }));
  }

  close(): void {
    this.closed = true;
  }
}

describe('LiveUpdates', () => {
  let sockets: Array<FakeSocket>;
  let changes: number;
  let signedOut: boolean;

  const latest = (): FakeSocket => {
    const socket = sockets.at(-1);
    if (socket === undefined) {
      throw new Error('No socket was opened');
    }
    return socket;
  };

  const subject = () =>
    new LiveUpdates(
      (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      'wss://mem.example.com/v1/changes/stream',
      {
        onChange: () => {
          changes += 1;
        },
        onSignedOut: () => {
          signedOut = true;
        },
      },
    );

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    changes = 0;
    signedOut = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('while the stream is open', () => {
    beforeEach(() => {
      subject().start();
      latest().opens();
    });

    it('refreshes on every message', () => {
      latest().says('41');
      latest().says('42');

      expect(changes).toBe(2);
    });

    it('doesn’t poll', () => {
      vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);

      expect(changes).toBe(0);
    });
  });

  describe('once the stream drops', () => {
    beforeEach(() => {
      subject().start();
      latest().opens();
      latest().drops();
    });

    it('polls every minute until it’s back', () => {
      vi.advanceTimersByTime(POLL_INTERVAL_MS * 2);

      expect(changes).toBe(2);
    });

    it('reconnects, backing off between tries', () => {
      vi.advanceTimersByTime(1000);
      latest().drops();
      vi.advanceTimersByTime(1999);
      const beforeBackoff = sockets.length;
      vi.advanceTimersByTime(1);

      expect(beforeBackoff).toBe(2);
      expect(sockets).toHaveLength(3);
    });

    it('stops polling once the stream is back', () => {
      vi.advanceTimersByTime(1000);
      latest().opens();
      vi.advanceTimersByTime(POLL_INTERVAL_MS * 2);

      expect(changes).toBe(0);
    });
  });

  describe('when the session is revoked', () => {
    beforeEach(() => {
      subject().start();
      latest().opens();
      latest().drops(4003);
    });

    it('signs out', () => {
      expect(signedOut).toBe(true);
    });

    it('gives up on the stream', () => {
      vi.advanceTimersByTime(MAX_WAIT);

      expect(sockets).toHaveLength(1);
      expect(changes).toBe(0);
    });
  });

  describe('once stopped', () => {
    it('closes the socket and tries no more', () => {
      const updates = subject();
      updates.start();
      const socket = latest();

      updates.stop();
      vi.advanceTimersByTime(MAX_WAIT);

      expect(socket.closed).toBe(true);
      expect(sockets).toHaveLength(1);
    });
  });
});

const MAX_WAIT = 10 * 60 * 1000;
