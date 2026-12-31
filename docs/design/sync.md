# Sync

The iOS app and the Watch app are offline-first. Each keeps a full local copy of the user's
categories, tasks, alarms and places, and syncs with the server through a change feed. The web
app, Electron app, CLI and MCP are online-only and don't use this protocol for writes.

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

## Pull

`GET /v1/changes?since=<cursor>&limit=<n>` returns every row in `categories`, `tasks`, `alarms` and
`places` with `seq > cursor`, in `seq` order, including tombstones. The response carries the next
cursor and a `hasMore` flag.

If the cursor is older than the tombstone purge horizon (30 days), the server returns `410 Gone`.
The client then discards its store and does a full resync from cursor `0`.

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
5. **Cycle conflicts.** If two offline moves would create a cycle in the category tree, the server
   applies the earlier one and rejects the move in the later one, leaving that category where it
   was.

Fractional `position` values make concurrent reorders safe. Two devices moving different tasks
touch different rows. Two devices inserting at the same spot produce close but distinct keys, so
neither reorder is lost.

## Triggering a sync

- On app launch, on return to the foreground, and after each local write.
- On a silent APNs push. The server sends one to every registered device, except the one that made
  the change, after each committed write.
- From background app refresh, as a fallback.

## Watch

The Watch has its own store and its own refresh token, and syncs directly with the server. When it
has no network but the phone is in range, it relays the same push and pull calls through
WatchConnectivity.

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
`needs_parse`.
