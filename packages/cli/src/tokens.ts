import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The tokens from the last sign-in or refresh. */
export type StoredTokens = {
  accessToken: string;
  refreshToken: string;
  /** When the access token expires, as an ISO 8601 instant. */
  expiresAt: string;
};

/** Somewhere to keep one server's tokens. */
export type TokenStore = {
  /** Where the tokens are kept, for telling the user. */
  readonly description: string;
  read: () => Promise<StoredTokens | undefined>;
  write: (tokens: StoredTokens) => Promise<void>;
  clear: () => Promise<void>;
};

/** The parts of `@napi-rs/keyring`'s `AsyncEntry` the CLI uses. */
export type KeychainEntry = {
  getPassword: () => Promise<string | null>;
  setPassword: (password: string) => Promise<void>;
  deletePassword: () => Promise<boolean>;
};

export const parseTokens = (text: string | null): StoredTokens | undefined => {
  if (text === null) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'accessToken' in value &&
    typeof value.accessToken === 'string' &&
    'refreshToken' in value &&
    typeof value.refreshToken === 'string' &&
    'expiresAt' in value &&
    typeof value.expiresAt === 'string'
  ) {
    return {
      accessToken: value.accessToken,
      refreshToken: value.refreshToken,
      expiresAt: value.expiresAt,
    };
  }
  return undefined;
};

/** Keeps tokens in the operating system's keychain. */
export class KeychainTokenStore implements TokenStore {
  readonly description = 'the system keychain';

  constructor(private readonly entry: KeychainEntry) {}

  async read(): Promise<StoredTokens | undefined> {
    return parseTokens(await this.entry.getPassword());
  }

  async write(tokens: StoredTokens): Promise<void> {
    await this.entry.setPassword(JSON.stringify(tokens));
  }

  async clear(): Promise<void> {
    await this.entry.deletePassword();
  }
}

/** Keeps tokens in a file only its owner can read, where there's no keychain. */
export class FileTokenStore implements TokenStore {
  readonly description: string;

  constructor(private readonly path: string) {
    this.description = path;
  }

  async read(): Promise<StoredTokens | undefined> {
    try {
      return parseTokens(await readFile(this.path, 'utf8'));
    } catch {
      return undefined;
    }
  }

  async write(tokens: StoredTokens): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await writeFile(this.path, JSON.stringify(tokens), { mode: 0o600 });
    // The mode above only applies when the file is created.
    await chmod(this.path, 0o600);
  }

  async clear(): Promise<void> {
    await rm(this.path, { force: true });
  }
}

/**
 * The keychain if one answers, otherwise the file. A headless Linux box often has no Secret
 * Service running, and an unsupported platform has no keyring binary at all.
 */
export const openTokenStore = async (
  openKeychain: () => Promise<KeychainEntry>,
  filePath: string,
): Promise<TokenStore> => {
  try {
    const entry = await openKeychain();
    await entry.getPassword();
    return new KeychainTokenStore(entry);
  } catch {
    return new FileTokenStore(filePath);
  }
};
