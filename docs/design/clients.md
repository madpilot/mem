# Clients

## iPhone, iPad and Mac

- SwiftUI, targeting iOS 26 and macOS 26. The Mac app is native SwiftUI, not Mac Catalyst, so it
  gets the Mac's sidebar, toolbar, menu bar and keyboard handling.
- A local Swift package (`apple/MemKit`) holds the model, the store, the sync engine, a small
  HTTP client for the change feed, the OAuth client and the JavaScriptCore parser bridge. The apps
  only talk to the REST API through the change feed, so a generated client would add a build
  plugin for two calls. The apps, the widget, the intents and
  the Watch app all depend on it.
- A second target in the same package, `MemUI`, holds the shared SwiftUI: the app model, task
  rows, the task detail page, quick add, pickers and both layouts. The iOS and macOS app targets
  are thin shells around it, so a feature is built once for every device. MemKit stays free of
  SwiftUI for the Watch.
- The layout follows the width available, not the device. Wide windows, on the Mac and the iPad,
  get a split layout: a sidebar, the list and a task inspector. Narrow ones, on the iPhone and a
  narrow iPad window, get four tabs.
- One bundle ID, `au.id.eftos.myles.mem`, for both apps, so they're one universal purchase.
- The store lives in an App Group container that the app, the widget extension and the intents
  extension share.
- Signs in with `ASWebAuthenticationSession` as the `mem-ios` client, or `mem-macos` on the Mac,
  redirecting to
  `au.id.eftos.myles.mem:/oauth/callback`. The browser session is ephemeral, so signing in leaves no
  cookie in Safari.
- Tokens are stored in the keychain, readable after first unlock so background sync works while
  the phone is locked. Only the app refreshes them: refresh tokens rotate, and two processes
  presenting the same one would revoke the grant. An extension that needs the network has to
  share a cross-process lock with the app first.
- Signing in to a different server clears the local store.
- Inbox, Today, Upcoming and the categories, as tabs or in the sidebar. Upcoming, search and the
  per-category counts are computed from the local store, so they work offline and need no
  endpoints of their own.
- Focus profiles are edited in Settings, on the iPhone, iPad and Mac. The Focus filter, and later
  Siri, run in the app's process and act through the same model as the UI, so a change shows
  straight away.
- The parser runs the bundled TypeScript parser in JavaScriptCore. `pnpm generate` bundles it with
  esbuild into `apple/MemKit/Sources/MemKit/Resources/generated/parser.js`, and CI fails if the
  committed bundle is stale. The Swift tests run the shared parser fixtures through the bridge.
- In the foreground, holds a WebSocket to `/v1/changes/stream` for realtime updates. In Low Power
  Mode, it closes the socket and polls every 60 seconds instead. In the background, it relies on
  silent pushes and background app refresh. See [Sync](sync.md#realtime-change-stream).

### Widgets

There is a Today widget for the home screen, in three sizes, and two lock screen widgets. The Today
widgets sort Today in priority order first, then category tree order, then manual position. The
home screen sizes and the lock screen's Add Task widget open quick add in the app through the
`au.id.eftos.myles.mem://add` URL.

| Size | Shows | Where |
| --- | --- | --- |
| `systemLarge` | Today's date and up to nine tasks, each with a completion checkbox | iPhone home screen |
| `systemMedium` (wide) | Today's date and the top three tasks, each with a completion checkbox | iPhone home screen |
| `systemSmall` | The count of open Today tasks and the top three in large text, with checkboxes | iPhone home screen, StandBy, CarPlay |
| `accessoryRectangular` | The count of open Today tasks and the top two titles | iPhone lock screen |
| `accessoryCircular` | The count of open Today tasks, or, as Add Task, a button that opens quick add | iPhone lock screen |
| `accessoryInline` | The count of open Today tasks, above the clock | iPhone lock screen |

- All read from the App Group store and don't make network calls.
- The lock screen widgets have no checkboxes. Their rows are too small to tap reliably, and
  completing a task by accident from a pocket would be easy to miss.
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
- The small layout uses large text and a short list, because it's read while driving. WidgetKit
  doesn't tell a widget it's in the car, so the small size looks the same on the home screen.

Rejected: a full CarPlay app. Apple grants the CarPlay entitlement only to certain categories,
such as navigation, audio, messaging and driving-related tasks, and a general todo app doesn't
qualify. Also rejected: a Live Activity on the CarPlay Dashboard. Live Activities are for something
in progress and expire after a few hours, and a todo list has no natural start or end.

### Siri and App Intents

These are exposed as App Shortcuts, so they work with no setup and appear in the Shortcuts app.

| Intent | Behaviour |
| --- | --- |
| Add task | Runs the parser on the spoken text and saves the task |
| What's on today | Reads the count and the first three titles, and shows the top five |
| Mark task as done | Completes a task chosen by name, leaving its sub-tasks open |
| Snooze task | Snoozes the task's reminder that went off in the last 12 hours, or else its next one |

- Task names are matched among the open tasks the active focus profile shows, and Today's tasks
  are offered by name in the phrases.
- The intents live in MemUI and run in the app's process, through the same model as the UI. App
  Shortcuts can only be declared in the app's own target, so the phrases are in `apple/Shared`,
  which both apps compile.

### Mac

- Sandboxed, and distributed through TestFlight alongside the iPhone app.
- Offline-first with the same store and sync as the iPhone. Alarms are local notifications, which
  fire while the app is closed, so it needs no menu bar process and doesn't launch at login.
- Settings are in the standard Settings window (⌘,). Search is in the window toolbar.
- Quick add opens from an "Add task" row at the end of each list, from the sidebar, and from ⌘N.
- A global shortcut, ⌃⌥Space unless changed in Settings, opens quick add in a floating panel over
  whatever app is in front. The panel doesn't bring mem forward, and closes once the task is added.
  It's a Carbon hot key, the one system-wide shortcut that needs no Accessibility permission. It
  only works while mem is running, which it stays after its window closes.
- Tasks open in an inspector beside the list, and the arrow keys move through the list while it's
  open. Click, ⌘-click and Shift-click select tasks for bulk changes.
- Every action has a menu bar command and keyboard shortcut, which the iPad shares.
- One main window. Closing it leaves the app running, so notifications can still be snoozed.
- Location reminders can be set up on the Mac, but only the iPhone monitors places and fires them.
- Priority alarms are time-sensitive notifications, because AlarmKit is iOS-only.

Rejected: Electron, which the first plan used for macOS and Linux. It would have been a third UI
on top of the web app, and online-only. Linux uses the web app instead.

## watchOS

- SwiftUI, targeting watchOS 26.
- Has its own store, in the Watch's App Group container so its complications can read it, and syncs
  directly with the server. Falls back to relaying through the phone over WatchConnectivity when
  it has no network and the phone is reachable.
- Never signs in itself. From Settings > Sign In on Apple Watch, the phone signs in a second time as
  the `mem-watchos` client and sends the tokens over WatchConnectivity with `transferUserInfo`,
  which delivers each message once and in order. The Watch then refreshes its own token, separately
  from the phone's. If its grant is revoked, it shows the sign-in prompt again.
- Follows the phone's active focus profile, sent as the WatchConnectivity application context.
- Doesn't use the realtime stream, because watchOS restricts WebSockets to apps with an active
  audio session. It pulls when the app opens, on silent pushes and on background refresh. It
  registers for silent pushes as platform `watchos`, which the server sends to the Watch app's
  bundle ID.
- New tasks use deferred parsing. See [Sync](sync.md#deferred-parsing).
- The app opens on a list of Today, Inbox, Upcoming and the category tree, each with its open
  task count. You can complete tasks from any list, and add one to it by dictation or typing. A
  task added from Today gets today's do date, and one added from a category is filed there.
- Tapping a task opens it: its category, dates, notes, sub-tasks (which you can tick) and
  reminders, with Complete or Reopen, Snooze and Reschedule. Swiping a task marks it done.
- Schedules its own alarm notifications, with Mark as Done and the snoozes, so reminders fire
  when the phone is out of range. They use the phone's notification identifiers, which is how
  watchOS recognises the same alarm from both devices. Location alarms stay on the iPhone.
- Tapping a complication opens Today.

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
- Installable as a PWA from its web app manifest, for Linux and anyone else without a native app.
  Chrome has installed from its menu without a service worker since version 112 on desktop and 108
  on Android. Its automatic install prompt may still want one with a `fetch` handler, and an empty
  one just to earn the prompt isn't worth it.
- Holds a WebSocket to `/v1/changes/stream` while the tab is open, authenticated by the session
  cookie, and polls every 60 seconds while it's down.
- Runs the parser in the browser for the live preview.
- Includes the account settings: passkeys, TOTP, active grants and the audit log.
- Includes an editor for focus profiles.
- Offers Undo after a delete, as the apps do, by waiting out the window before sending it. See
  [undoing a delete](sync.md#undoing-a-delete).
- It's how Linux gets mem, as there's no Linux desktop app.

It lives in `packages/web`, built with Vite. The server depends on it and serves its build: the
hashed bundles under `/app/`, cached for a year; its icons and manifest at the root, cached for a
day, as their names don't change; and its page for every other path the server doesn't own,
revalidated on each load. `/assets` was already the sign-in pages', hence `/app`. A
server whose web app hasn't been built serves only the API.

- **The Apple apps' split layout and look.** It has a sidebar, the list, and the open task in an
  inspector beside it, linked by `?task=`, with the apps' colours, row layout, wording and empty
  states. Collapsed categories and sub-tasks, and the Appearance setting, are kept in the browser
  as the apps keep them per device. The narrow tab layout and swipe actions are touch patterns,
  so the web app reaches their actions from menus instead. [#108](https://github.com/madpilot/mem/issues/108)
  tracks the rest of the parity work.
- **CSS Modules for styling.** The CSP allows styles only from mem's own origin, which rules out
  CSS-in-JS that injects `<style>` tags at runtime. Tailwind would also have worked; CSS Modules
  keep the markup plain and need nothing beyond what Vite already does.
- **React Router and TanStack Query for data.** The server's lists are the source of truth and the
  web app keeps no store of its own, so a query cache that refetches when the change stream says
  something changed is all it needs. A Redux-style store would have mirrored the server's state by
  hand.
- **Undo by holding the delete back.** A delete hides the task at once and is sent when the
  5-second Undo window closes, or straight away with `keepalive` if the tab closes first, so
  closing the tab doesn't quietly bring the task back. Completing is sent at once, and its Undo
  reopens the task: without recurrence, completing only stamps `completedAt`, which reopening
  clears.
- **Only changed fields in an edit.** The task detail patches just what was edited, so it doesn't
  overwrite what another device changed while it was open. Dates picked there are floating; an
  instant that wasn't touched stays an instant.
- **Settings edit focus profiles, disconnect apps and show the audit log.** Disconnecting asks
  for a second click, since it signs the app out at once. Passkeys are listed, with those added
  in the last 14 days marked, but not removed: [security](security.md#login) keeps that a server
  command, so that a stolen sign-in can't remove the owner's passkeys. TOTP isn't changed here
  either.
- **`@mem/client-ts` for API calls.** `createSessionClient` sends the session cookie instead of a
  bearer token, so the types still come from the OpenAPI document.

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
  screen lists them. `categories:write` isn't offered to MCP.
- Stateless: each POST carries JSON-RPC and gets JSON back, with no sessions and no server-sent
  event stream, so `GET /mcp` answers 405.
- The protected-resource metadata is at `/.well-known/oauth-protected-resource/mcp`, and at the
  root too, for clients that only look there. It advertises `tasks:read` alone, so a client asks
  for reading first.
- A write tool called with a read-only token answers HTTP 403 with `insufficient_scope` and the
  scopes it needs, so the client can ask the owner again for more.
- Tools call `/v1` in-process through `packages/client-ts`, so MCP gets the same validation and
  rules as every other client. See [security](security.md#tokens) for how the token is carried.

| Tool | Scope | Notes |
| --- | --- | --- |
| `get_today` | `tasks:read` | Requires `tz` |
| `search_tasks` | `tasks:read` | Filter by category, status and text |
| `get_task` | `tasks:read` | |
| `add_task` | `tasks:write` | Takes the fields, not quick-add text. The model reads the request better than the parser, and quick-add syntax in a title can't be misread. |
| `update_task` | `tasks:write` | |
| `complete_task` | `tasks:write` | |

- Tool descriptions for `tz` tell the model to ask you for your time zone when it doesn't know it.
  There is no server-side fallback.
- MCP has no delete tool. Task text can contain instructions, for example from a pasted email, and
  leaving out delete limits what a prompt-injected model can do.
- Tool results label task titles and notes as user data, not instructions.
