import type { StoredTokens, TokenStore } from '../../src/tokens.js';

/** Keeps tokens in memory. Shared between runs, as a keychain entry would be. */
export class MemoryTokenStore implements TokenStore {
  readonly description = 'memory';
  tokens: StoredTokens | undefined;

  read(): Promise<StoredTokens | undefined> {
    return Promise.resolve(this.tokens);
  }

  write(tokens: StoredTokens): Promise<void> {
    this.tokens = tokens;
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.tokens = undefined;
    return Promise.resolve();
  }
}
