import type { Migration } from 'kysely/migration';
import { initial } from './2026-12-31-initial.js';
import { totpReplay } from './2026-12-31T0900-totp-replay.js';
import { auditClientNetwork } from './2026-12-31T1100-audit-client-network.js';
import { serialiseUserWrites } from './2026-12-31T1200-serialise-user-writes.js';
import { notifyChanges } from './2026-12-31T1300-notify-changes.js';
import { syncHorizons } from './2026-12-31T1400-sync-horizons.js';
import { subTasks } from './2027-01-01T1000-sub-tasks.js';
import { archiveCategories } from './2027-01-01T1100-archive-categories.js';
import { webauthnChallenges } from './2026-12-31T1000-webauthn-challenges.js';

// Listed explicitly rather than read from the filesystem, so the bundled server image can't run a
// migration file that isn't part of the build. Kysely runs them in name order, so each name is a
// date and time, `YYYY-MM-DDTHHMM-description`; a bare date sorts before any time on that day.
export const migrations: Record<string, Migration> = {
  '2026-12-31-initial': initial,
  '2026-12-31T0900-totp-replay': totpReplay,
  '2026-12-31T1000-webauthn-challenges': webauthnChallenges,
  '2026-12-31T1100-audit-client-network': auditClientNetwork,
  '2026-12-31T1200-serialise-user-writes': serialiseUserWrites,
  '2026-12-31T1300-notify-changes': notifyChanges,
  '2026-12-31T1400-sync-horizons': syncHorizons,
  '2027-01-01T1000-sub-tasks': subTasks,
  '2027-01-01T1100-archive-categories': archiveCategories,
};
