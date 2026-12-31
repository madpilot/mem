import type { Migration } from 'kysely/migration';
import { initial } from './2026-12-31-initial.js';

// Listed explicitly rather than read from the filesystem, so the bundled server image can't run a
// migration file that isn't part of the build. Names sort in the order they run.
export const migrations: Record<string, Migration> = {
  '2026-12-31-initial': initial,
};
