import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What `mem login` remembers between runs. */
export type CliConfig = {
  /** The server's origin, such as `https://mem.example.com`. */
  server: string;
};

/** `$XDG_CONFIG_HOME/mem`, or `~/.config/mem`. */
export const configDir = (env: NodeJS.ProcessEnv, home: string): string =>
  join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'mem');

const isConfig = (value: unknown): value is CliConfig =>
  typeof value === 'object' &&
  value !== null &&
  'server' in value &&
  typeof value.server === 'string';

/** Reads and writes `config.json` in the config directory. */
export class ConfigStore {
  constructor(private readonly dir: string) {}

  async read(): Promise<CliConfig | undefined> {
    let text: string;
    try {
      text = await readFile(join(this.dir, 'config.json'), 'utf8');
    } catch {
      return undefined;
    }
    const parsed: unknown = JSON.parse(text);
    return isConfig(parsed) ? parsed : undefined;
  }

  async write(config: CliConfig): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(join(this.dir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  }
}
