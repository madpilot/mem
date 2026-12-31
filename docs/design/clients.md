# Clients

## iOS

- SwiftUI, targeting iOS 26.
- A local Swift package (`apple/TodoKit`) holds the model, the store, the sync engine, the
  generated API client and the JavaScriptCore parser bridge. The app, the widget, the intents and
  the Watch app all depend on it.
- The store lives in an App Group container that the app, the widget extension and the intents
  extension share.
- Signs in with `ASWebAuthenticationSession`. Tokens are stored in an App Group keychain access
  group, so the extensions can make API calls.
- The parser runs the bundled TypeScript parser in JavaScriptCore.

### Widget

- A wide (`systemMedium`) widget shows Today: priority order first, then category tree order, then
  manual position.
- It reads from the App Group store and doesn't make network calls.
- Its timeline reloads after every local write or sync, on Focus changes, and at local midnight.
- Each row has a checkbox that completes the task through an App Intent.

### Siri and App Intents

These are exposed as App Shortcuts, so they work with no setup and appear in the Shortcuts app.

| Intent | Behaviour |
| --- | --- |
| Add task | Runs the parser on the spoken text and saves the task |
| What's on today | Reads the top of Today and shows a snippet |
| Complete task | Completes a task chosen by name |
| Snooze task | Snoozes a task's next alarm |

## watchOS

- SwiftUI, targeting watchOS 26.
- Has its own store, and syncs directly with the server. Falls back to relaying through the phone
  over WatchConnectivity when it has no network.
- Never signs in itself. The phone gets a separate refresh token for it and sends that over
  WatchConnectivity.
- New tasks use deferred parsing. See [Sync](sync.md#deferred-parsing).
- The app shows Today, and you can complete tasks from it.

### Complications

| Family | Shows |
| --- | --- |
| Rectangular | The next 2 or 3 Today tasks |
| Circular, corner | The count of open Today tasks |

Tapping a complication opens the Today list.

## Web

- A React SPA, served by the server from the same origin.
- Uses a backend-for-frontend (BFF). The server runs the OAuth flow and holds the tokens. The
  browser gets only an HttpOnly, `Secure`, `SameSite=Strict` session cookie.
- Online-only. No service worker, no Web Push.
- Runs the parser in the browser for the live preview.
- Includes the account settings: passkeys, TOTP, active grants and the audit log.

## Electron (macOS and Linux)

- Wraps the web UI and calls the API directly with its own OAuth tokens, not the BFF cookie.
- Signs in through the system browser with a loopback redirect, using PKCE.
- Stores the refresh token with Electron `safeStorage`. On Linux, that needs a Secret Service
  provider such as GNOME Keyring or KWallet. Without one, `safeStorage` falls back to a hardcoded
  key, so the app refuses to save the token and asks you to sign in each launch.
- Launches at login, minimised to the menu bar or tray.
- A global shortcut opens a quick-add box with the parser preview.
- Online-only. It polls `/v1/changes` every 60 seconds and on window focus, and keeps alarms in an
  in-memory schedule while running.

## CLI

- Subcommands:

  ```sh
  todo add "Buy line #fishing !!2 sat"
  todo today
  todo list --category Fishing
  todo done 0193f6
  todo snooze 0193f6 1h
  todo login
  ```

- `--json` on every command prints machine-readable output.
- Lists show the shortest unique ID prefix, and every command accepts it.
- `todo today` sends the system time zone as `tz`. `--tz` overrides it.
- Signs in with the OAuth device authorization grant, so it works over SSH.
- Stores tokens in the OS keychain where one is available. Otherwise it uses a file with mode
  `0600`.
- No interactive TUI in v1.

## MCP

- A remote MCP endpoint at `/mcp` on the same server, using the Streamable HTTP transport.
- Protected by the same OAuth server. Publishes protected-resource metadata and supports dynamic
  client registration, so claude.ai and Claude Code can connect without manual setup.
- Clients get `tasks:read` by default. Write scopes must be requested explicitly, and the consent
  screen lists them.

| Tool | Scope | Notes |
| --- | --- | --- |
| `get_today` | `tasks:read` | Requires `tz` |
| `search_tasks` | `tasks:read` | Filter by category, status and text |
| `get_task` | `tasks:read` | |
| `add_task` | `tasks:write` | Runs the parser. Requires `tz`. |
| `update_task` | `tasks:write` | |
| `complete_task` | `tasks:write` | |

- Tool descriptions for `tz` tell the model to ask you for your time zone when it doesn't know it.
  There is no server-side fallback.
- MCP has no delete tool. Task text can contain instructions, for example from a pasted email, and
  leaving out delete limits what a prompt-injected model can do.
- Tool results label task titles and notes as user data, not instructions.
