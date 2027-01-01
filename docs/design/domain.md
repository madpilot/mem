# Domain

## Glossary

| Term | Meaning |
| --- | --- |
| Task | A thing to do. Belongs to exactly one category. |
| Category | A named, nestable container for tasks. Names are unique across the whole tree. |
| Inbox | The default category. It can't be deleted, renamed or nested. |
| Priority | 1 to 4. 1 is the highest and 3 is the default. |
| Do date | When you intend to work on the task. Puts the task in Today. |
| Deadline | When the task is due. Separate from the do date. |
| Floating time | A wall-clock date or time that follows you across time zones. "9am" stays at 9am. |
| Instant | A fixed point in time. "In 15 minutes" resolves to an instant. |
| Today | The computed list of tasks to work on now. See [Today](#today). |
| Alarm | A trigger that notifies you about a task, at a time or at a place. |
| Priority alarm | An alarm delivered through AlarmKit so it breaks through silent mode and Focus. |
| Place | A named location with a radius, used by location alarms. |
| Logbook | The list of completed tasks. |
| Focus profile | A named, synced set of hidden categories. An iOS Focus filter applies one. |
| Tombstone | A soft-deleted row, kept so the sync feed can tell clients about the delete. |

## Categories

- Categories nest to any depth. Each has a `parent_id` and a fractional `position` among its
  siblings.
- Names are unique per user, case-insensitively, regardless of parent. "Personal > Fishing" and
  "Work > Fishing" can't both exist.
- Names can contain spaces.
- The Inbox always exists, sits at the top level and can't be deleted.
- A move that would create a cycle is rejected.
- Deleting a category moves its tasks, open and completed, to its parent, or to the Inbox for a
  top-level category. Its child categories move up one level, after their new siblings.

**Category tree order** is a depth-first walk of the tree, visiting siblings by `position`. The
Inbox comes first.

## Tasks

- A task has a title, optional notes, a priority, an optional do date, an optional deadline, zero
  or more alarms, and a `position`.
- `position` is a fractional index that orders tasks within the same category and priority.
  Reordering a task updates only that task's row.
- When a task's priority changes, it moves to the end of its new priority group.
- Completing a task sets `completed_at`. Completion can be undone. Completed tasks appear in the
  Logbook.
- Deleting a task leaves a tombstone, which is purged after 30 days.

## Sub-tasks

- A task can hold sub-tasks through `parent_task_id`. They go one level deep: a sub-task can't have
  sub-tasks, and a task with sub-tasks can't become one.
- A sub-task shares its parent's category. Moving the parent moves its sub-tasks. A sub-task can't
  move on its own without first becoming a top-level task again.
- Sub-tasks keep their own priority, dates and alarms. Their `position` orders them among their
  siblings, whatever their priority.
- Completing a parent leaves its sub-tasks as they are unless the client asks to complete them
  too. The iPhone asks; the CLI and MCP take a flag. Reopening a parent leaves its sub-tasks alone.
- Deleting a parent deletes its sub-tasks and their alarms.
- Today, Upcoming and search list a sub-task by its own dates, with its parent's title as context.
  Category lists nest sub-tasks under their parent.

## Recurrence (reserved)

Recurring tasks are out of scope for v1. Two nullable columns are reserved for them, so that adding
them later doesn't break the API:

- `recurrence_rule`: an RFC 5545 (iCalendar) `RRULE` string, without `DTSTART`, such as
  `FREQ=WEEKLY;BYDAY=MO,WE`. The task's do date is the start, so floating times keep working.
- `recurrence_basis`: `schedule` repeats on the rule's calendar, whenever you complete the task.
  `completion` counts the interval from when you complete it, as in "3 days after I last did it".

RRULE is the format Google Calendar, Apple Calendar and Outlook use, and both TypeScript (`rrule`)
and Swift have libraries for it. RRULE only schedules from a fixed start, so it can't express "after
completion" on its own. `recurrence_basis` covers that.

Rejected: ISO 8601 repeating intervals (`R/2026-01-05/P1W`). They only repeat a fixed duration, so
they can't express "every Monday and Wednesday" or "the last day of the month". Also rejected: a
`jsonb` rule in a format of our own, which would need its own parser on every platform.

## Dates

Do dates and deadlines each take one of three shapes:

| Shape | Stored as | Example input | Behaviour across time zones |
| --- | --- | --- | --- |
| Floating date | `date` | "friday" | Friday wherever you are |
| Floating date and time | `date` + `time` | "tomorrow 9am" | 9am wherever you are |
| Instant | `timestamptz` | "in 15 minutes" | A fixed point in time |

Natural-language dates produce floating values. Relative times produce instants.

To compare an instant against a calendar day, the client converts it to a local date in the time
zone it was given.

## Today

A task is in Today when it's open (not completed, not deleted) and either of these holds:

- Its do date is today or earlier.
- Its deadline is today or earlier. This applies whatever the do date is, so a passed deadline is
  never hidden behind a future do date.

"Today" is the calendar date in the client's time zone. On iPhone that's the zone chosen in
Settings. Every API call that depends on today requires a `tz` parameter. There is no
server-side home time zone.

Today is sorted by:

1. Priority, 1 first.
2. Category tree order.
3. The task's `position` within its category and priority.

Today has no manual ordering of its own. Overdue tasks are marked, but they don't sort ahead of
others.

The iPhone and Mac apps split Today into sections, each kept in this order:

1. Deadlines: the deadline is today or earlier.
2. Overdue: the do date is before today, and no deadline has come due.
3. Today: the rest.

Overdue's Reschedule moves every Overdue task's do date to one new day and can be undone. It
never touches a task in Deadlines, because a deadline can't move and a new do date would hide
that it's due.

The widgets (including CarPlay), complication, CLI, web app, Mac app and MCP all use this
exact definition. On the iPhone and Watch, the active focus profile removes its hidden categories
from it.

## Parser grammar

The parser turns one line of text into a task draft. It takes the text, the current instant, the
time zone and the list of category names.

| Token | Effect | Notes |
| --- | --- | --- |
| `#name` | Sets the category | Matches the longest existing category name after the `#`, case-insensitively. "#fishing trips" matches "Fishing Trips". If nothing matches, the task goes to the Inbox and the token stays in the title. |
| `!!1` to `!!4` | Sets the priority | `!!0`, `!!5` and other values stay in the title. |
| A natural date or time | Sets the do date | For example "tomorrow 9am", "fri", "next week". |
| A relative time | Sets the do date as an instant | For example "in 15 minutes", "in 2 hours". |
| `due <date>` or `by <date>` | Sets the deadline | For example "due fri", "by 5pm thursday". |

Recognised tokens are removed from the title. Clients show a live preview of what the parser
matched, and you can undo any single match before saving.

Further rules:

- Relative minutes and hours ("in 15 minutes", "in 1 hour 30 minutes") produce an instant.
  Relative days and weeks ("in 3 days", "next week") produce a floating date.
- A time that has already passed today means tomorrow. A weekday that is today means today.
- One `at` or `on` directly before the do date is removed with it, so "Lunch at noon" becomes
  "Lunch".
- The first date that isn't a deadline becomes the do date. Later dates stay in the title.
- `#` only starts a category at the start of a word, so `alice#work` is left alone.
- Category and priority tokens are matched before dates, so a category such as "Friday plans" is
  never read as a date.
- Undoing a match re-runs the parser with that kind of match skipped, which leaves its token in the
  title.
- If only tokens were typed, the title is empty, and clients refuse to save.

There is one implementation, in TypeScript, built on chrono-node:

- The server, web app, CLI and MCP import it directly.
- iOS and macOS run the same bundle in JavaScriptCore.
- watchOS has no JavaScriptCore. The Watch saves the raw text, the instant it was entered and the
  time zone, and the server parses it at the next sync. See [Sync](sync.md#deferred-parsing).

### Examples

| Input | Title | Category | Priority | Do date | Deadline |
| --- | --- | --- | --- | --- | --- |
| `Buy line #fishing !!2 sat` | Buy line | Fishing | 2 | Saturday (floating) | — |
| `Call bank in 15 minutes` | Call bank | Inbox | 3 | now + 15 min (instant) | — |
| `Tax return due 31 oct !!1` | Tax return | Inbox | 1 | — | 31 Oct (floating) |
| `Draft spec #work tomorrow 9am by fri` | Draft spec | Work | 3 | Tomorrow 09:00 (floating) | Friday (floating) |
| `Email #nope` | Email #nope | Inbox | 3 | — | — |

These examples seed the shared fixture corpus in [`packages/parser/fixtures/parser.json`](../../packages/parser/fixtures/parser.json). See [Testing and delivery](testing-and-delivery.md).
