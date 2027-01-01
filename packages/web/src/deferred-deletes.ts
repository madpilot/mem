/** How long Undo is offered after a delete, the same as in the apps. */
export const UNDO_WINDOW_MS = 5000;

export type SendDelete = (id: string, keepalive: boolean) => Promise<void>;

/** Called once a held delete has been sent: `error` is undefined if it went through. */
export type DeleteSettled = (id: string, error: unknown) => void;

/**
 * Deletes held back until their Undo window has passed. Delete wins on the server, so the web app,
 * which has no local store to restore from, can only offer Undo by not sending the delete yet.
 */
export class DeferredDeletes {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly send: SendDelete,
    private readonly windowMs: number,
    private readonly settled: DeleteSettled,
  ) {}

  hold(id: string): void {
    if (this.timers.has(id)) {
      return;
    }
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.dispatch(id, false);
      }, this.windowMs),
    );
  }

  /** Drops a held delete. False if it had already been sent. */
  undo(id: string): boolean {
    const timer = this.timers.get(id);
    if (timer === undefined) {
      return false;
    }
    clearTimeout(timer);
    this.timers.delete(id);
    return true;
  }

  /** Sends every held delete now, in a form that survives the page closing. */
  flush(): void {
    for (const [id, timer] of this.timers) {
      clearTimeout(timer);
      void this.dispatch(id, true);
    }
    this.timers.clear();
  }

  private async dispatch(id: string, keepalive: boolean): Promise<void> {
    try {
      await this.send(id, keepalive);
      this.settled(id, undefined);
    } catch (error) {
      this.settled(id, error);
    }
  }
}
