import { readFileSync } from 'node:fs';
import { AuditEventType, recordAuditEvent } from '../auth/audit.js';
import { Passkeys, relyingParty } from '../auth/passkeys.js';
import { loadServerConfig } from '../config.js';
import { createDatabase } from '../db/connect.js';

// Lists or removes passkeys. Run it inside the server container:
//   docker compose exec server node dist/bin/passkeys.js list
//   docker compose exec server node dist/bin/passkeys.js remove <id>
// It's a server command rather than a page, so removing a passkey needs access to the host, not
// just a sign-in that might be the one being cleaned up after.

const USAGE = 'Usage: passkeys list | passkeys remove <id>';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const config = loadServerConfig(process.env, (path) => readFileSync(path, 'utf8').trim());
const db = createDatabase(config.database);
const passkeys = new Passkeys(db, relyingParty(config.publicUrl));
const [command, id] = process.argv.slice(2);

try {
  if (command === 'list') {
    const all = await passkeys.list();
    if (all.length === 0) {
      console.log('There are no passkeys.');
    }
    for (const passkey of all) {
      const lastUsed = passkey.lastUsedAt === null ? 'never' : passkey.lastUsedAt.toISOString();
      console.log(
        `${passkey.id}  ${passkey.name}  added ${passkey.createdAt.toISOString()}  last used ${lastUsed}`,
      );
    }
  } else if (command === 'remove' && id !== undefined) {
    const removed = UUID.test(id) ? await passkeys.remove(id) : undefined;
    if (removed === undefined) {
      console.error(`There's no passkey with the ID ${id}.`);
      process.exitCode = 1;
    } else {
      await recordAuditEvent(db, {
        type: AuditEventType.PasskeyRemoved,
        userId: null,
        clientId: null,
        ip: null,
        userAgent: null,
        details: { passkeyId: removed.id, name: removed.name },
      });
      console.log(`Removed ${removed.name}.`);
    }
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} finally {
  await db.destroy();
}
