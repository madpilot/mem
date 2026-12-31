import { open, rm, stat } from 'node:fs/promises';
import { CliError } from './errors.js';

const RETRY_MS = 100;
const WAIT_MS = 15_000;
// A lock older than this was left by a process that died while refreshing.
const STALE_MS = 30_000;

export type Sleep = (ms: number) => Promise<void>;

/**
 * A lock file shared by every `mem` process. Refresh tokens rotate, and the server revokes the
 * whole grant when a spent one is reused, so two processes must never refresh at once.
 */
export class FileLock {
  constructor(
    private readonly path: string,
    private readonly sleep: Sleep,
  ) {}

  async withLock<RESULT>(work: () => Promise<RESULT>): Promise<RESULT> {
    await this.acquire();
    try {
      return await work();
    } finally {
      await rm(this.path, { force: true });
    }
  }

  private async acquire(): Promise<void> {
    for (let waited = 0; waited < WAIT_MS; waited += RETRY_MS) {
      try {
        const handle = await open(this.path, 'wx', 0o600);
        await handle.close();
        return;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
          throw error;
        }
      }
      if (await this.isStale()) {
        await rm(this.path, { force: true });
        continue;
      }
      await this.sleep(RETRY_MS);
    }
    throw new CliError(
      `Another mem command is refreshing the sign-in. If none is, delete ${this.path}.`,
    );
  }

  private async isStale(): Promise<boolean> {
    try {
      const { mtimeMs } = await stat(this.path);
      return Date.now() - mtimeMs > STALE_MS;
    } catch {
      return false;
    }
  }
}
