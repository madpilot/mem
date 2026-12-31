import type { LightMyRequestResponse } from 'fastify';
import type { components } from '../../src/api/generated/schema.js';
import type { Clock } from '../../src/auth/interactions.js';
import { HybridClock } from '../../src/sync/hlc.js';
import type { ApiClient } from './api.js';

type Schemas = components['schemas'];
type Change = Schemas['Change'];
type Entity = Schemas['Operation']['entity'];

/** A write as the device queues it; the server checks its shape when it's pushed. */
type QueuedOperation = {
  entity: Entity;
  id: string;
  fields: Record<string, unknown>;
  clocks: Record<string, string>;
};

/** A row as a device stores it: the server's latest copy, keyed by entity and ID. */
export type StoredRow = Change['row'];

const keyOf = (entity: Entity, id: string): string => `${entity}:${id}`;

/**
 * An offline-first device in miniature. It stamps its own writes with its own HLC node, queues
 * them while offline, then pushes and pulls like the iOS and Watch apps will.
 */
export class FakeSyncClient {
  private readonly hlc: HybridClock;
  private readonly pending: Array<QueuedOperation> = [];
  private readonly rows = new Map<string, StoredRow>();
  private cursor: string | undefined;

  constructor(
    private readonly api: ApiClient,
    node: string,
    clock: Clock,
  ) {
    this.hlc = new HybridClock(node, clock);
  }

  /** Queues a write to some fields of a row, every field stamped with one new stamp. */
  write(entity: Entity, id: string, fields: Record<string, unknown>): void {
    const stamp = this.hlc.tick();
    const clocks = Object.fromEntries(Object.keys(fields).map((field) => [field, stamp]));
    this.pending.push({ entity, id, fields, clocks });
  }

  /** Sends every queued write in one batch. */
  async push(): Promise<LightMyRequestResponse> {
    const response = await this.api.call('pushChanges', {
      method: 'POST',
      url: '/v1/changes',
      body: { operations: this.pending },
    });
    if (response.statusCode === 200) {
      this.pending.length = 0;
      this.store(response.json<Schemas['OperationResult']>().changes);
    }
    return response;
  }

  /** Pulls every page after the device's cursor. */
  async pull(limit = 100): Promise<void> {
    let hasMore = true;
    while (hasMore) {
      const query = new URLSearchParams({ limit: String(limit) });
      if (this.cursor !== undefined) {
        query.set('since', this.cursor);
      }
      const response = await this.api.call('pullChanges', {
        method: 'GET',
        url: `/v1/changes?${query.toString()}`,
      });
      const batch = response.json<Schemas['ChangeBatch']>();
      this.store(batch.changes);
      this.cursor = batch.cursor;
      hasMore = batch.hasMore;
    }
  }

  async sync(): Promise<void> {
    await this.push();
    await this.pull();
  }

  row(entity: Entity, id: string): StoredRow | undefined {
    return this.rows.get(keyOf(entity, id));
  }

  /** Every stored row, without the server's bookkeeping, for comparing two devices. */
  snapshot(): Record<string, unknown> {
    return Object.fromEntries([...this.rows.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }

  private store(changes: Array<Change>): void {
    for (const change of changes) {
      this.rows.set(keyOf(change.entity, change.row.id), change.row);
    }
  }
}
