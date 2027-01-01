/** Runs tasks one at a time, in the order they were given. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<RESULT>(task: () => Promise<RESULT>): Promise<RESULT> {
    const result = this.tail.then(task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}
