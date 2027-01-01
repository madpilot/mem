import type { Kysely } from 'kysely';
import type { Clock } from '../auth/interactions.js';
import type { Database } from '../db/schema.js';
import { purgeExpired } from './purge.js';
import type { PurgeResult } from './purge.js';

const HOUR_MS = 60 * 60 * 1000;

export type PurgeReporter = {
  done: (result: PurgeResult) => void;
  failed: (error: unknown) => void;
};

/**
 * Purges now and then every hour, skipping a run while the last is still going. Returns a function
 * that stops it. Running in the server process, rather than as a cron container, keeps deployment
 * to one long-lived container.
 */
export const schedulePurge = (
  db: Kysely<Database>,
  clock: Clock,
  report: PurgeReporter,
  intervalMs = HOUR_MS,
): (() => void) => {
  let running = false;
  const runOnce = (): void => {
    if (running) {
      return;
    }
    running = true;
    purgeExpired(db, clock())
      .then(report.done, report.failed)
      .finally(() => {
        running = false;
      });
  };
  runOnce();
  const timer = setInterval(runOnce, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
};
