import type { Clock } from '../auth/interactions.js';

const MAX_COUNTER = 0xffff;

/** How far ahead of the server's wall clock an observed stamp may be and still count. */
export const MAX_DRIFT_MS = 60 * 1000;

/** The parts of an HLC stamp: `<16-digit ms>-<4-hex counter>-<node>`. */
type Stamp = {
  ms: number;
  counter: number;
};

const parse = (stamp: string): Stamp | undefined => {
  const match = /^(\d{16})-([0-9a-f]{4})-[0-9a-z]{4,32}$/.exec(stamp);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { ms: Number(match[1]), counter: Number.parseInt(match[2], 16) };
};

const later = (a: Stamp, b: Stamp): Stamp => {
  if (a.ms !== b.ms) {
    return a.ms > b.ms ? a : b;
  }
  return a.counter >= b.counter ? a : b;
};

/**
 * The server's hybrid logical clock. Every stamp it issues sorts after every stamp it has issued or
 * seen, so a server write always beats the field values it replaces, even when a device's clock
 * runs ahead of the server's.
 */
export class HybridClock {
  private last: Stamp = { ms: 0, counter: 0 };

  constructor(
    private readonly nodeId: string,
    private readonly clock: Clock,
  ) {}

  /**
   * Issues a stamp later than the wall clock, every earlier stamp, and each of `observed` that's no
   * more than `MAX_DRIFT_MS` ahead of the wall clock.
   */
  tick(observed: Iterable<string> = []): string {
    const now = this.clock().getTime();
    let latest = later(this.last, { ms: now, counter: -1 });
    for (const stamp of observed) {
      const parsed = parse(stamp);
      // A stamp far in the future would drag every later stamp there with it, and one past 2^53 ms
      // can't even be held exactly. It's ignored rather than clamped: sync refuses such stamps
      // from devices, so only a bug could have stored one.
      if (parsed !== undefined && parsed.ms <= now + MAX_DRIFT_MS) {
        latest = later(latest, parsed);
      }
    }

    const next =
      latest.counter < MAX_COUNTER
        ? { ms: latest.ms, counter: latest.counter + 1 }
        : { ms: latest.ms + 1, counter: 0 };
    this.last = next;
    return `${String(next.ms).padStart(16, '0')}-${next.counter.toString(16).padStart(4, '0')}-${this.nodeId}`;
  }
}
