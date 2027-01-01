# Sync

The iPhone, iPad, Mac and Watch apps are offline-first. Each keeps a full local copy of the user's
categories, tasks, alarms, places and focus profiles, and syncs with the server through a change feed. The web
app, CLI and MCP are online-only and don't use this protocol for writes. The web app does use
the change feed and the [realtime change stream](#realtime-change-stream)
to stay current.

## Why offline-first

The widget, complications, Siri intents, local notifications, AlarmKit alarms and geofences all run
on-device, often with no network. They need a local copy of the data either way. Making that copy
writable lets the iPhone and Watch accept edits offline too.

Rejected: an online-only API with a read-only cache on the device. Capture from the Watch or Siri
would fail without a connection, which defeats the point of quick capture.

## Clocks

Each field write carries a hybrid logical clock (HLC) stamp: physical milliseconds, a counter, and
a node ID unique to the device, encoded so it sorts lexicographically. HLC stamps tolerate device
clock drift better than wall-clock timestamps, and they still order writes from the same device
correctly.

The server keeps its own HLC node and advances it on every write it receives.

A stamp more than a minute ahead of the server's clock is refused. Accepted, it would make that
write impossible to overwrite until the clock caught up, and it would drag every later server
stamp forward with it. The server's own clock ignores any such stamp it finds already stored.

## Pull

`GET /v1/changes?since=<cursor>&limit=<n>` returns every row in `categories`, `tasks`, `alarms`,
`places` and `focus_profiles` with `seq > cursor`, in `seq` order, including tombstones. The response carries the next
cursor and a `hasMore` flag.

If the cursor is older than the tombstone purge horizon (30 days), the server returns `410 Gone`.
The client then discards its store and does a full resync from cursor `0`.

The server purges tombstones older than 30 days every hour, and records each user's highest purged
`seq` in `sync_horizons`. A pull from a nonzero cursor below it answers `410`, because the device
may have missed a delete. The check runs after the rows are read: a purge that commits first is
caught by the check, and one that commits later can only remove rows the pull already returned.
A row something still refers to, such as a deleted task with a recently deleted alarm, waits
until that row is purged too.

A device that has been offline longer than 30 days pulls before it pushes. Its queued writes may
refer to purged rows, which the server would refuse, so on `410` it drops the queue along with the
store.

## Push

`POST /v1/changes` takes a batch of operations:

```json
{
  "operations": [
    {
      "entity": "task",
      "id": "0193f6c2-...",
      "fields": { "title": "Buy line", "priority": 2 },
      "clocks": { "title": "0001735603200000-0000-a1b2", "priority": "0001735603200000-0000-a1b2" }
    }
  ]
}
```

The server applies each operation in one transaction, then returns the resulting rows and the new
cursor. A create is an operation on an ID the server hasn't seen.

## Undoing a delete

Delete wins on the server, so a delete can only be undone before the server has it. A device applies
a task or category delete locally at once, but holds its writes back from the push for the Undo
window plus a few seconds' grace. Undo puts back only the fields the delete wrote, so anything
pulled in the meantime survives, and drops the held writes. If the app quits during the hold, the
delete syncs on the next launch.

The apps show Undo for 5 seconds. The web app, which is online-only, should wait out the same
window before it sends the delete. The CLI has no deletes.

## Merge rules

1. **Per-field last-writer-wins.** For each field, the server applies the incoming value only if
   its HLC stamp is greater than the stamp in `field_clocks`. Edits to different fields of the same
   row never conflict.
2. **Completion isn't undone by edits.** Editing a completed task's other fields leaves it
   completed. Only an explicit write to `completed_at`, which `reopen` produces, reopens it.
3. **Delete wins.** Once `deleted_at` is set, the server discards later operations on that row,
   whatever their stamps.
4. **Uniqueness conflicts.** If a create or rename breaks category name uniqueness, for example
   when two offline devices both create "Fishing", the server keeps the earlier write. It renames
   the later one by appending " (2)", and returns the rename so the client sees it.
5. **Sets are one field.** A focus profile's `hidden_category_ids` is replaced as a whole, with one
   HLC stamp. Concurrent edits to the same profile's set resolve by last-writer-wins, not by
   merging the two sets.
6. **Cycle conflicts.** If two offline moves would create a cycle in the category tree, the server
   applies the earlier one and rejects the move in the later one, leaving that category where it
   was. Sub-tasks work the same way: a write that would nest tasks two levels deep leaves the task
   where it was. A sub-task always takes its parent's category. The server writes a parent's new
   category to its sub-tasks, and puts a sub-task moved on its own back in its parent's.
7. **Writes into deleted rows.** A task written into a category another device deleted moves to
   that category's nearest live ancestor, or the Inbox, which is where the deleted category's own
   tasks went. A category whose parent was deleted moves to the parent's nearest live ancestor, or
   the top level. A sub-task whose parent task was deleted moves to the top level. An alarm added to a
   deleted task or place is stored already deleted, so the device that added it learns it's gone.
8. **Deleting a category moves its contents.** The server moves the category's tasks and child
   categories as it does over REST, and stamps each move, so every device takes it. Deleting the
   Inbox is refused.
9. **Server overrides are stamped.** Whenever the server keeps or picks a value other than the one
   sent (a rename, a refused move or delete, a parsed field), it stamps that field with its own
   clock. The device takes the server's value on its next pull instead of keeping its own.

An operation that names a field without a stamp, a row of the wrong kind, or an alarm trigger that
differs from the stored one fails the whole batch with `400`. An alarm's trigger can't change; a
device deletes the alarm and adds a new one. Operations on categories or focus profiles need the
`categories:write` scope, as they do over REST.

### Commit order

Every write to a synced table takes a per-user advisory lock before touching any row, and holds it
until commit. `seq` comes from one global sequence, so without the lock a write could draw a lower
`seq` than another but commit after it. A device that pulled in between would move its cursor past
the late row and never see it. Serialising a user's writes makes their `seq` order the commit
order. It also stops two concurrent category moves from making a cycle. The row trigger that
assigns `seq` takes the same lock, so a write that forgets to can't break the guarantee.

The push response's cursor is the `seq` of the last row it returns. Rows other devices wrote
before the push may sit below it, so a device keeps pulling from its own cursor rather than
jumping to this one.

Fractional `position` values make concurrent reorders safe. Two devices moving different tasks
touch different rows. Two devices inserting at the same spot produce close but distinct keys, so
neither reorder is lost.

## Realtime change stream

Clients that are running and online hold a WebSocket to `GET /v1/changes/stream`. After each
committed write, the server sends every open socket for that user a small message with the new
`seq`:

```json
{ "type": "changed", "seq": 18234 }
```

A client that receives a `seq` greater than its cursor pulls `GET /v1/changes` as usual. The socket
only says that something changed. Rows still arrive through the change feed.

Rejected: sending the changed rows over the socket. That would be a second delivery path with its
own ordering, gap and scope-checking problems. A notification followed by a pull keeps one merge
path, and costs one extra round trip.

### Fan-out

The trigger that assigns `seq` also runs `pg_notify('changes', '<user_id>:<seq>')`, so every
write announces itself, including writes from psql or another instance. Postgres delivers the
notification only when the transaction commits, so a client never learns about a write that was
rolled back. Each server instance holds one `LISTEN changes` connection and forwards notifications
to its sockets. A batch sends one notification per row, so the listener coalesces each user's
notifications to the highest `seq` before passing them on. The same listener triggers the silent
APNs pushes.

If the listener's connection drops, it reconnects with backoff from 1 to 60 seconds. Notifications
sent while it was down are lost, so each socket also re-reads the user's current `seq` on every
ping, and a client hears about a missed write within 30 seconds.

Rejected: an in-process event emitter. It's enough for one container, but it misses writes made by
other instances or by the migrate container, and it would have to be replaced before the server
could run more than one replica.

### Connection lifecycle

- The server sends a ping every 30 seconds. nginx-proxy's default read timeout is 60 seconds, so a
  quiet connection stays open.
- The connection lasts no longer than its access token. When the token expires, the server closes
  the socket with code `4001`. The client refreshes the token and reconnects. The server checks the
  grant on every ping, so a revoked grant's sockets close within 30 seconds with code `4003`, and
  the client doesn't reconnect.
- Authentication and the scope check run before the upgrade, so a refused client gets an HTTP
  `401` or `403`, not a socket that closes at once. A request that isn't an upgrade gets `426`.
- Clients send nothing but pongs, so the server refuses frames larger than 1 KiB.
- On connect, the server sends the current `seq` straight away, so a client that missed messages
  while disconnected catches up.
- Reconnects use exponential backoff with jitter, from 1 second up to 60 seconds.
- While a socket is down, the client polls `GET /v1/changes` every 60 seconds.
- The server allows at most 10 open sockets per grant. The next one is closed with code `4029`.

### Which clients use it

| Client | Realtime behaviour |
| --- | --- |
| iOS, foreground | WebSocket. Falls back to polling every 60 seconds when Low Power Mode is on. |
| iOS, background | No socket, because iOS suspends it. Silent pushes and background app refresh, as before. |
| Watch | No socket. watchOS limits low-level networking, including `URLSessionWebSocketTask`, to apps with an active audio session. Silent pushes, background refresh, and a pull when the app opens. |
| Mac | WebSocket while running, with polling as the fallback. |
| Web | WebSocket while the tab is open, with polling as the fallback. |
| CLI, MCP | None. Each command or tool call reads fresh data. |

On iOS, the app checks `ProcessInfo.processInfo.isLowPowerModeEnabled` when it comes to the
foreground, and listens for `NSProcessInfoPowerStateDidChange`. When Low Power Mode turns on, the
app closes the socket and starts polling. When it turns off, the app stops polling and reconnects.

## Triggering a sync

- On app launch, on return to the foreground, and after each local write.
- On a `changed` message from the realtime stream.
- On a silent APNs push. The server sends one to every registered device after each committed
  write, when it has APNs credentials. It includes the device that made the change: the change
  feed only says which user changed, and that device's sync is an empty pull. Changes made while
  a round of pushes is going out are covered by one more round, not one each.
- A device is registered against the grant that registered it. Pushes skip, and forget, devices
  whose grant has been revoked or has expired.
- From polling, while the stream is unavailable or iOS is in Low Power Mode.
- From background app refresh, as a fallback.

## Watch

The Watch has its own store and its own refresh token, and syncs directly with the server. When it
has no network but the phone is in range, it relays the same push and pull calls through
WatchConnectivity. The phone makes them with its own access token, which is safe because both
devices act for the one user. Only an unreachable server falls back to the relay: any other error
came from the server, which would give the phone the same answer.

Rejected: a Watch that only shows what the phone last pushed to it. Complications would go stale
whenever the phone is out of range.

## Deferred parsing

watchOS has no JavaScriptCore, so the Watch can't run the parser. When you add a task on the Watch,
it stores:

- `raw_input`: the text you entered or dictated.
- `input_at`: the instant you entered it.
- `input_tz`: the Watch's time zone at that moment.
- `needs_parse = true`.

The task shows its raw text as its title until it syncs. The server then runs the parser with
`now = input_at` and `tz = input_tz`, so that "in 15 minutes" means 15 minutes after you said it,
not after the sync. The server writes the parsed fields with its own HLC stamps and clears
`needs_parse`. A category, do date or deadline that the Watch set and the text doesn't name is
kept, so a task added from Today or a category stays there.
