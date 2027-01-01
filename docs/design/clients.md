# Clients

## iOS

- SwiftUI, targeting iOS 26.
- A local Swift package (`apple/MemKit`) holds the model, the store, the sync engine, a small
  HTTP client for the change feed, the OAuth client and the JavaScriptCore parser bridge. The apps
  only talk to the REST API through the change feed, so a generated client would add a build
  plugin for two calls. The app, the widget, the intents and
  the Watch app all depend on it.
- The store lives in an App Group container that the app, the widget extension and the intents
  extension share.
- Signs in with `ASWebAuthenticationSession` as the `mem-ios` client, redirecting to
  `com.madpilot.mem:/oauth/callback`. The browser session is ephemeral, so signing in leaves no
  cookie in Safari.
- Tokens are stored in the keychain, readable after first unlock so background sync works while
  the phone is locked. Only the app refreshes them: refresh tokens rotate, and two processes
  presenting the same one would revoke the grant. An extension that needs the network has to
  share a cross-process lock with the app first.
- Signing in to a different server clears the local store.
- Four tabs: Inbox, Today, Upcoming and Browse. Upcoming, search and the per-category counts are
  computed from the local store, so they work offline and need no endpoints of their own.
- The parser runs the bundled TypeScript parser in JavaScriptCore. `pnpm generate` bundles it with
  esbuild into `apple/MemKit/Sources/MemKit/Resources/generated/parser.js`, and CI fails if the
  committed bundle is stale. The Swift tests run the shared parser fixtures through the bridge.
- In the foreground, holds a WebSocket to `/v1/changes/stream` for realtime updates. In Low Power
  Mode, it closes the socket and polls every 60 seconds instead. In the background, it relies on
  silent pushes and background app refresh. See [Sync](sync.md#realtime-change-stream).

### Widgets

There is one Today widget, in three sizes. All sort Today in priority order first, then category
tree order, then manual position, and all have a button that opens quick add in the app through
the `com.madpilot.mem://add` URL.

| Size | Shows | Where |
| --- | --- | --- |
| `systemLarge` | Today's date and up to nine tasks, each with a completion checkbox | iPhone home screen |
| `systemMedium` (wide) | Today's date and the top three tasks, each with a completion checkbox | iPhone home screen |
| `systemSmall` | The count of open Today tasks and the top three, with checkboxes | iPhone home screen, StandBy, CarPlay |

- All read from the App Group store and don't make network calls.
- Timelines reload after every local write or sync, on Focus changes, and at local midnight.
- Checkboxes complete the task through an App Intent, which writes to the App Group store with
  its own HLC node ID. The write syncs the next time the app runs, in the foreground, from a
  silent push or from background refresh: the widget never holds tokens, because only the app
  refreshes them.
- The app suspends the store when it goes to the background, so it never holds a lock on the
  shared database while suspended, which iOS punishes by killing the app.

### CarPlay

In iOS 26, CarPlay shows iPhone widgets that support `systemSmall`, so the small Today widget
appears on the CarPlay widget screen. That needs no CarPlay entitlement and no CarPlay app.

- The active focus profile applies, so a Driving Focus linked to a "Driving" profile can hide work
  categories in the car.
- On touchscreen cars, CarPlay widgets can be interactive. Reports of some third-party widgets not
  responding in the car mean the checkbox needs testing in a real car before it's relied on.
- The small layout uses large text and a short list, because it's read while driving.

Rejected: a full CarPlay app. Apple grants the CarPlay entitlement only to certain categories,
such as navigation, audio, messaging and driving-related tasks, and a general todo app doesn't
qualify. Also rejected: a Live Activity on the CarPlay Dashboard. Live Activities are for something
in progress and expire after a few hours, and a todo list has no natural start or end.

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
- Doesn't use the realtime stream, because watchOS restricts WebSockets to apps with an active
  audio session. It pulls when the app opens, on silent pushes and on background refresh.
- New tasks use deferred parsing. See [Sync](sync.md#deferred-parsing).
- The app shows Today, and you can complete tasks from it.

### Complications

| Family | Shows |
| --- | --- |
| Rectangular | The next 2 or 3 Today tasks |
| Circular, corner | The count of open Today tasks |

Tapping a complication opens the Today list.

The Watch has no Focus filter of its own. The phone sends it the active focus profile ID over
WatchConnectivity, and the Watch reads the profile's hidden categories from its own synced store.

## Web

- A React SPA, served by the server from the same origin.
- Uses a backend-for-frontend (BFF). The server runs the OAuth flow and holds the tokens. The
  browser gets only an HttpOnly, `Secure`, `SameSite=Strict` session cookie.
- Online-only. No service worker, no Web Push.
- Holds a WebSocket to `/v1/changes/stream` while the tab is open, authenticated by the session
  cookie, and polls every 60 seconds while it's down.
- Runs the parser in the browser for the live preview.
- Includes the account settings: passkeys, TOTP, active grants and the audit log.
- Includes an editor for focus profiles.

## Electron (macOS and Linux)

- Wraps the web UI and calls the API directly with its own OAuth tokens, not the BFF cookie.
- Signs in through the system browser with a loopback redirect, using PKCE.
- Stores the refresh token with Electron `safeStorage`. On Linux, that needs a Secret Service
  provider such as GNOME Keyring or KWallet. Without one, `safeStorage` falls back to a hardcoded
  key, so the app refuses to save the token and asks you to sign in each launch.
- Launches at login, minimised to the menu bar or tray.
- A global shortcut opens a quick-add box with the parser preview.
- Online-only. It holds a WebSocket to `/v1/changes/stream` and pulls `/v1/changes` when told
  something changed, so edits from other devices appear in real time. While the socket is down, it
  polls every 60 seconds and on window focus. See
  [Sync](sync.md#realtime-change-stream).
- Keeps alarms in an in-memory schedule while running, and updates it after every pull.

## CLI

- Published as `@madpilot/mem`, because `mem` is taken on npm. The package declares two `bin`
  entries, so installing it creates both a `mem` and a `todo` command, with no install script.
- Subcommands:

  ```sh
  mem add "Buy line #fishing !!2 sat"
  mem today
  mem list --category Fishing
  mem done 0193f6
  mem snooze 0193f6 1h
  mem login
  ```

- `--json` on every command prints machine-readable output.
- Lists show the shortest unique ID prefix, and every command accepts it.
- `mem today` sends the system time zone as `tz`. `--tz` overrides it.
- Signs in with the OAuth device authorization grant, so it works over SSH.
- Stores tokens in the OS keychain where one is available. Otherwise it uses a file with mode
  `0600`.
- Refreshes the access token under a lock file shared by every `mem` process. Refresh tokens
  rotate, and reusing a spent one revokes the grant, so two commands run at once must not both
  refresh.
- `mem add` sends the raw text with the current time and time zone, and the server parses it, so
  the CLI and the server can't disagree about what the text means.
- `mem snooze` snoozes every time-based alarm on the task. Location alarms have no time to move.
- Bundled with esbuild into one file, so the workspace's private API client doesn't have to be
  published. Its only runtime dependency is the keychain binding.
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
