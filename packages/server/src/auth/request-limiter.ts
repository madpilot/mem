import type { Clock } from './interactions.js';

type Window = {
  startedAt: number;
  count: number;
};

const WINDOW_MS = 60 * 1000;

/**
 * Counts requests per key in fixed one-minute windows. It's held in memory: a restart clears it,
 * which only matters to someone who can restart the server.
 */
export class RequestLimiter {
  private readonly windows = new Map<string, Window>();
  private lastPruned = 0;

  constructor(
    private readonly perMinute: number,
    private readonly clock: Clock,
  ) {}

  /** Counts a request. Returns how many seconds to wait, or 0 if it's allowed. */
  hit(key: string): number {
    const now = this.clock().getTime();
    this.prune(now);

    const current = this.windows.get(key);
    if (current === undefined || now - current.startedAt >= WINDOW_MS) {
      this.windows.set(key, { startedAt: now, count: 1 });
      return 0;
    }
    current.count += 1;
    if (current.count <= this.perMinute) {
      return 0;
    }
    return Math.ceil((current.startedAt + WINDOW_MS - now) / 1000);
  }

  private prune(now: number): void {
    if (now - this.lastPruned < WINDOW_MS) {
      return;
    }
    this.lastPruned = now;
    for (const [key, window] of this.windows) {
      if (now - window.startedAt >= WINDOW_MS) {
        this.windows.delete(key);
      }
    }
  }
}
