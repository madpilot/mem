# mem CLI

The command-line client for [mem](https://github.com/madpilot/mem), a self-hosted todo list.

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Buy line #fishing !!2 sat"
mem today
```

Installing it adds two commands, `mem` and `todo`, which do the same thing.

## Commands

| Command                      | What it does                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------- |
| `mem login [server]`         | Signs in with a code you confirm in a browser, so it works over SSH.             |
| `mem logout`                 | Forgets the stored sign-in.                                                      |
| `mem add <text>`             | Adds a task. The server reads `#category`, `!!priority` and dates from the text. |
| `mem today`                  | Shows today's tasks.                                                             |
| `mem list`                   | Lists open tasks. `--category`, `--status` and `--search` narrow it.             |
| `mem done <id>`              | Completes a task.                                                                |
| `mem snooze <id> <duration>` | Snoozes a task's time alarms, for a duration such as `15m`, `1h` or `1h30m`.     |

Every command takes `--json` for machine-readable output. Lists show each task's shortest unique
ID, and every command accepts any unique prefix of at least 6 characters.

Dates are read and shown in the system time zone. `--tz Australia/Melbourne` uses another.

## Where it keeps things

- The server's address: `config.json` in `$XDG_CONFIG_HOME/mem`, or `~/.config/mem`.
  `MEM_SERVER` or `--server` overrides it.
- Tokens: the system keychain. Where there isn't one, such as a Linux server with no Secret
  Service, a `tokens-<host>.json` file in the same directory that only you can read.
