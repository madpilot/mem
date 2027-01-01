import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import type { Clock } from '../auth/interactions.js';
import type { ApnsTransport } from './apns.js';

/** Reports a push that failed for a reason other than a dead token. */
export type PushErrorHandler = (error: unknown, message: string) => void;

// Answers meaning the token will never work again. Anything else, such as 429 or 5xx, is
// transient: the next change sends another push anyway.
const DEAD_TOKEN_REASONS = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered']);

/**
 * Sends a silent push to each of a user's devices after their data changes, so the app syncs in
 * the background. It doesn't skip the device that made the change: the change feed doesn't say
 * which one did, and that device's sync is then an empty pull.
 */
export class SyncPusher {
  private readonly sending = new Set<string>();
  private readonly again = new Set<string>();

  constructor(
    private readonly db: Kysely<Database>,
    private readonly transport: ApnsTransport,
    private readonly clock: Clock,
    private readonly onError: PushErrorHandler,
  ) {}

  /**
   * Pushes to the user's devices. A change that arrives while a round of pushes is going out
   * queues one more round, not one per change.
   */
  async notify(userId: string): Promise<void> {
    if (this.sending.has(userId)) {
      this.again.add(userId);
      return;
    }
    this.sending.add(userId);
    try {
      do {
        this.again.delete(userId);
        await this.pushAll(userId);
      } while (this.again.has(userId));
    } finally {
      this.sending.delete(userId);
    }
  }

  private async pushAll(userId: string): Promise<void> {
    await this.forgetRevoked(userId);
    const devices = await this.db
      .selectFrom('pushDevices')
      .select(['id', 'platform', 'apnsToken', 'apnsEnvironment'])
      .where('userId', '=', userId)
      .execute();
    await Promise.all(
      devices.map(async (device) => {
        try {
          const result = await this.transport.sendBackground(
            device.apnsEnvironment,
            device.platform,
            device.apnsToken,
          );
          if (
            result.status === 410 ||
            (result.status === 400 && DEAD_TOKEN_REASONS.has(result.reason ?? ''))
          ) {
            await this.db.deleteFrom('pushDevices').where('id', '=', device.id).execute();
          } else if (result.status !== 200) {
            this.onError(
              new Error(`APNs answered ${String(result.status)} ${result.reason ?? ''}`),
              'silent push refused',
            );
          }
        } catch (error) {
          this.onError(error, 'silent push failed');
        }
      }),
    );
  }

  // A device registered under a grant that has since been revoked or has expired must not hear
  // about changes any more.
  private async forgetRevoked(userId: string): Promise<void> {
    await this.db
      .deleteFrom('pushDevices')
      .where('userId', '=', userId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('oidcPayloads')
              .select('oidcPayloads.id')
              .where('oidcPayloads.type', '=', 'Grant')
              .whereRef('oidcPayloads.id', '=', 'pushDevices.grantId')
              .where((inner) =>
                inner.or([
                  inner('oidcPayloads.expiresAt', 'is', null),
                  inner('oidcPayloads.expiresAt', '>', this.clock()),
                ]),
              ),
          ),
        ),
      )
      .execute();
  }
}
