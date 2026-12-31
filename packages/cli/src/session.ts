import { CliError } from './errors.js';
import type { FileLock } from './lock.js';
import { refreshTokens } from './oauth.js';
import type { OAuthDependencies } from './oauth.js';
import type { StoredTokens, TokenStore } from './tokens.js';

// Refreshed this long before expiry, so a token doesn't expire between here and the server.
const EARLY_REFRESH_MS = 60_000;

/** Hands out a current access token for one server, refreshing it when it's about to expire. */
export class Session {
  constructor(
    private readonly server: string,
    private readonly store: TokenStore,
    private readonly lock: FileLock,
    private readonly deps: OAuthDependencies,
  ) {}

  async accessToken(): Promise<string> {
    const tokens = await this.store.read();
    if (tokens === undefined) {
      throw new CliError('Not signed in. Run mem login.');
    }
    if (this.isFresh(tokens)) {
      return tokens.accessToken;
    }
    return this.lock.withLock(async () => {
      // Another process may have refreshed while this one waited for the lock. Refreshing again
      // with the spent token would revoke the grant.
      const latest = await this.store.read();
      if (latest === undefined) {
        throw new CliError('Not signed in. Run mem login.');
      }
      if (this.isFresh(latest)) {
        return latest.accessToken;
      }
      const next = await refreshTokens(this.server, latest.refreshToken, this.deps);
      if (next === undefined) {
        await this.store.clear();
        throw new CliError('Your sign-in expired or was revoked. Run mem login.');
      }
      await this.store.write(next);
      return next.accessToken;
    });
  }

  private isFresh(tokens: StoredTokens): boolean {
    return new Date(tokens.expiresAt).getTime() - this.deps.now().getTime() > EARLY_REFRESH_MS;
  }
}
