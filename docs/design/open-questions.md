# Open questions

## Decided

- **Deleting a category that has tasks or children** ([#1](https://github.com/madpilot/mem/issues/1)). Its tasks, open and completed, move to its
  parent category, or to the Inbox for a top-level category, and its child categories move up one
  level. The Inbox can't be deleted. See [the domain rules](domain.md#categories).

## Still to decide

These weren't settled during the design interview. Each has a recommendation.

2. **Undoing a delete** ([#2](https://github.com/madpilot/mem/issues/2)). Tombstones last 30 days, so restoring is possible. Recommendation: offer
   "Undo" for a few seconds after a delete in every UI, and don't build a Trash view in v1.
3. **What happens to alarms when their task is completed** ([#3](https://github.com/madpilot/mem/issues/3)). Recommendation: completing a task
   cancels its pending alarms on every device, and reopening restores them.
4. **A relative alarm whose anchor is cleared** ([#4](https://github.com/madpilot/mem/issues/4)). For example, "15 minutes before the deadline", and
   then the deadline is removed. Recommendation: the alarm stays stored but is inactive, and the UI
   shows it as inactive until the anchor returns.

## Assumptions made while writing these documents

These weren't discussed directly. Correct any that are wrong.

- Priority 1 is the highest and 4 the lowest.
- Categories have a manual sibling order, which defines the category tree order used by Today. The
  Inbox comes first.
- When a task's priority changes, it moves to the end of its new priority group.
- A relative alarm on a date-only anchor, and the "tomorrow morning" snooze option, use 09:00 local
  time.
- Errors use `application/problem+json`.
- Place radii are limited to between 50 m and 5,000 m.
- The realtime stream notifies clients and they then pull, rather than receiving rows over the
  socket.
- The web app uses the realtime stream as well as the Apple apps.
- iOS polls every 60 seconds in Low Power Mode, the same interval as the fallback on other clients.
- A focus profile's hidden categories resolve by last-writer-wins on the whole set, not by merging.
- The Watch follows the phone's active focus profile rather than having a Focus filter of its own.
- Creating, editing and deleting focus profiles needs the `categories:write` scope.
- The small widget is the only CarPlay surface. There's no CarPlay app or Live Activity.
- In a category name conflict from offline creation, the later write is renamed with a " (2)"
  suffix.
- The CLI falls back to a `0600` token file when no OS keychain is available.
