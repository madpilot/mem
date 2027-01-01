# API

## Contract

[`packages/api-spec/openapi.yaml`](../../packages/api-spec/openapi.yaml) is the contract. Write it by hand, then generate from it:

- The TypeScript client (`packages/client-ts`), used by the web app, the CLI and MCP.
- The Swift client, using swift-openapi-generator, in the Apple Swift package.
- Request and response validators on the server.

A server response that doesn't validate against the document fails the contract tests in CI.

## Conventions

- Every path starts with `/v1`. Additive changes, such as new optional fields or new endpoints,
  stay in `/v1`. Breaking changes go to `/v2`, and `/v1` keeps running until every client has
  moved, because old iOS builds stay installed.
- Request bodies reject unknown fields (`additionalProperties: false`).
- Errors use `application/problem+json` (RFC 9457).
- Timestamps are RFC 3339 instants. Floating values use separate `date` (`YYYY-MM-DD`) and `time`
  (`HH:MM`) fields, matching the [date shapes](domain.md#dates).
- Every endpoint that depends on "today" requires a `tz` query parameter holding an IANA time
  zone name, such as `Australia/Melbourne`. Requests without it fail with `400`.
- IDs are UUIDv7. List responses also return each task's shortest unique prefix, for the CLI.
- Lists are paginated with an opaque `cursor` and `limit`.
- Task paths (`/v1/tasks/{id}` and below) accept a full UUID or a unique prefix of at least 6
  characters. An ambiguous prefix returns `409`. Other paths take full UUIDs only.
- Do dates, deadlines and absolute alarm times are tagged unions on `kind`: `floatingDate`,
  `floatingDateTime` or `instant`. Absolute alarms accept only the last two, because an alarm needs
  a time.
- Alarms can't change what triggers them. `PATCH /v1/alarms/{id}` changes `isPriority` or clears a
  snooze. To change the trigger, delete the alarm and create a new one.
- Deleting a category moves its contents as [the domain rules](domain.md#categories) describe.
  Deleting the Inbox returns `409`.
- Sequence numbers and cursors are strings, so clients never round a `bigint` through a
  JavaScript number.

## Endpoints

### Categories

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `GET /v1/categories` | `tasks:read` | The whole tree, in tree order |
| `POST /v1/categories` | `categories:write` | Create a category |
| `PATCH /v1/categories/{id}` | `categories:write` | Rename, move or reorder |
| `DELETE /v1/categories/{id}` | `categories:write` | Delete. See [open questions](open-questions.md). |

### Tasks

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `GET /v1/today?tz=` | `tasks:read` | The Today list, sorted |
| `GET /v1/tasks` | `tasks:read` | Filter by `category`, `parent` (sub-tasks of a task), `status` (`open` or `completed`) and `q` (text search) |
| `GET /v1/tasks/{id}` | `tasks:read` | One task with its alarms |
| `POST /v1/tasks` | `tasks:write` | Create from structured fields, or from `rawInput`, `inputAt` and `inputTz` for deferred parsing |
| `PATCH /v1/tasks/{id}` | `tasks:write` | Update fields, including `position` and `parentTaskId` |
| `POST /v1/tasks/{id}/complete` | `tasks:write` | Mark complete. `?subtasks=true` also completes its open sub-tasks. |
| `POST /v1/tasks/{id}/reopen` | `tasks:write` | Undo completion |
| `DELETE /v1/tasks/{id}` | `tasks:write` | Delete with its sub-tasks, leaving tombstones |

### Alarms and places

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `POST /v1/tasks/{id}/alarms` | `tasks:write` | Add an alarm |
| `PATCH /v1/alarms/{id}` | `tasks:write` | Update an alarm |
| `POST /v1/alarms/{id}/snooze` | `tasks:write` | Set `snoozed_until` |
| `DELETE /v1/alarms/{id}` | `tasks:write` | Delete an alarm |
| `GET /v1/places` | `tasks:read` | List places |
| `POST /v1/places`, `PATCH /v1/places/{id}`, `DELETE /v1/places/{id}` | `tasks:write` | Manage places |

Places are listed by name, ignoring case. Deleting a place deletes the location alarms that use it,
and deleting a task deletes its alarms. A location alarm must name a live place, or it's refused
with `400`.

### Focus profiles

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `GET /v1/focus-profiles` | `tasks:read` | List profiles |
| `POST /v1/focus-profiles` | `categories:write` | Create a profile |
| `PATCH /v1/focus-profiles/{id}` | `categories:write` | Rename, change hidden categories or the notify setting |
| `DELETE /v1/focus-profiles/{id}` | `categories:write` | Delete a profile. A Focus linked to it stops hiding anything. |

Profiles are listed by name, ignoring case. `hiddenCategoryIds` must name live categories when it's
written, or the write is refused with `400`. A category deleted later stays in the list, and
clients ignore it.

`GET /v1/tasks` lists open tasks by priority, then position. Completed tasks come most recently
completed first, which suits the Logbook. Neither list is in category tree order; only Today is.

`POST /v1/tasks` with raw input parses it straight away, using `inputAt` as now and `inputTz` as the
time zone, so the task comes back with `needsParse: false`. If the text is only tokens, the raw text
stays as the title rather than leaving it empty.

Task fields include `recurrenceRule` and `recurrenceBasis` from the start, always `null` in v1, so
adding recurrence later doesn't change the shape of the API.

### Sync

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `GET /v1/changes?since=&limit=` | `tasks:read` | Rows changed after a cursor. Returns `410 Gone` if the cursor is older than the tombstone purge horizon. |
| `GET /v1/changes/stream` | `tasks:read` | WebSocket upgrade. Sends `{ "type": "changed", "seq": n }` after each committed write. |
| `POST /v1/changes` | `tasks:write` | Apply a batch of field-level writes from an offline client. Operations on categories or focus profiles also need `categories:write`. |
| `POST /v1/devices` | `tasks:read` | Register an APNs token for silent sync pushes |
| `DELETE /v1/devices/{id}` | `tasks:read` | Unregister a device |

See [Sync](sync.md) for the payloads and merge rules.

OpenAPI 3.1 can't describe WebSocket messages. The stream's message types are defined as schemas
under `components/schemas` in `openapi.yaml`, so they're generated into the TypeScript and Swift
clients like everything else. The upgrade endpoint itself is documented in a description, with a
`101` response.

### Account

| Method and path | Scope | Purpose |
| --- | --- | --- |
| `GET /v1/account/grants` | `account:admin` | List active OAuth grants per client |
| `DELETE /v1/account/grants/{id}` | `account:admin` | Revoke a grant |
| `GET /v1/account/audit` | `account:admin` | Read the audit log |
| `GET /v1/account/passkeys` | `account:admin` | List passkeys. Removing one is a server command |

### Outside `/v1`

These aren't in the OpenAPI document:

- OAuth and discovery, served by `oidc-provider`: `/.well-known/oauth-authorization-server`,
  `/.well-known/openid-configuration`, `/.well-known/oauth-protected-resource`, and `/oauth/*`.
- Login UI and the BFF session endpoints for the web app: `/auth/*`.
  - `GET /auth/web/login?returnTo=/path` starts a sign-in as the `mem-web` client. The state and
    PKCE verifier wait in a signed, 10-minute `__Host-mem_login` cookie.
  - `GET /auth/web/callback` exchanges the code, stores the tokens encrypted in `web_sessions`,
    sets `__Host-mem_session` and sends the browser to `returnTo`, if it's a path on this origin.
  - `POST /auth/web/logout` revokes the session's grant and clears the cookie. It needs the app's
    own `Origin`.
  - A session lasts 14 days without use. Its access token is refreshed just before it expires, one
    refresh at a time, so that requests arriving together refresh it only once: a second refresh
    would present a spent refresh token and revoke the grant.
  - `returnTo` is resolved as a browser would resolve it, and anything that isn't on this origin
    becomes `/`.
- The MCP endpoint: `/mcp`.
- Liveness and readiness: `/healthz` and `/readyz`.
