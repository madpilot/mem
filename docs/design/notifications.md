# Notifications and alarms

## Alarm kinds

A task has zero or more alarms. Each alarm is one of:

| Kind | Fires | Example |
| --- | --- | --- |
| Absolute | At a set date and time, floating or instant | "3pm Friday" |
| Relative | At an offset from the do date or the deadline | "15 minutes before the deadline" |
| Location | On arriving at or leaving a place | "When I leave Home" |

A relative alarm on a date-only anchor uses 09:00 local time as the anchor time.

An alarm can be off without being deleted, and comes back on by itself:

- **On a completed task.** Completing a task turns off its alarms on every device, because each
  device leaves completed tasks out when it schedules. Reopening the task turns them back on.
- **With no anchor.** A relative alarm whose do date or deadline is cleared stays stored but can't
  fire. Setting the anchor again turns it back on.

The task page shows an alarm that's off as dimmed, with the reason, such as "Off until the task has
a deadline".

Any alarm can be a **priority alarm**.

## Where alarms fire

Each device schedules its own notifications from the alarms it has synced. The server never sends a
visible notification.

| Device | How alarms fire |
| --- | --- |
| iPhone | `UNUserNotificationCenter` for normal alarms. AlarmKit for priority alarms. `CLMonitor` for location alarms. |
| Watch | Mirrors iPhone notifications through the system. Schedules nothing itself. |
| Mac | `UNUserNotificationCenter`, as on the iPhone. Location alarms fire only on the iPhone. |
| Web, CLI, MCP | No alarms. |

Rejected: visible notifications pushed from the server through APNs. That needs a network
connection at the moment the alarm is due, and an alarm that depends on the network isn't
reliable.

The cost of local scheduling is that the iPhone and the Mac can both fire for the same
alarm. That's acceptable: they're often in different places, and dismissing or snoozing on one
syncs to the other.

## Priority alarms

Priority alarms use AlarmKit (iOS 26). AlarmKit alarms sound through silent mode and Focus after a
one-time permission prompt.

Rejected: Critical Alerts. They need an entitlement that Apple grants only for health, safety and
security apps, which a todo app won't get.

AlarmKit is iOS-only, so on the Mac a priority alarm is a time-sensitive notification.

- The app asks for AlarmKit access the first time there's a priority alarm to schedule. Until it's
  given, or if it's refused, priority alarms stay time-sensitive notifications, which get past
  notification summaries and Focus modes that allow them but don't sound in silent mode.
- Each firing gets a UUID derived from the alarm's ID and fire time, because AlarmKit keeps no data
  of its own to match on. After every sync or local write, the app cancels the AlarmKit alarms that
  are no longer wanted and schedules the missing ones.
- The alarm shows the task's title, with Stop and Snooze. Snooze moves it 15 minutes and syncs, so
  every device moves it too.
- The simulator refuses AlarmKit access, so priority alarms can only be tested on a device.

## Snooze

Snooze is synced state, not a device-only reschedule. Snoozing sets `alarms.snoozed_until`, which
syncs, so every device reschedules or cancels to match.

The options are 5 minutes, 15 minutes, 1 hour, tomorrow morning (09:00 local) and a custom time.
The iPhone offers them as notification actions, and the custom time opens the app.

A snooze only delays an alarm: it fires at the later of its own time and `snoozed_until`, so a
snooze left over from before the alarm's time is ignored.

## Scheduling on iPhone

- After every sync or local write, the app works out each time-based alarm's next firing on open
  tasks and replaces its pending notifications with the soonest 64, the most iOS keeps.
- Absolute alarms fire at their wall-clock time in the time zone chosen in the app's settings, or
  at their instant. The app takes the phone's zone on first launch, and asks before switching when
  the phone moves to another, so a trip doesn't silently move every reminder. The widget uses the
  same zone.
- Notifications offer Mark as Done alongside the snooze options. Both run in the background and
  sync straight away.
- Priority alarms go to AlarmKit when it's allowed. See [Priority alarms](#priority-alarms).

## Location reminders

- You define named **places**, each an address with a radius. Places sync.
- A location alarm fires on arriving at or leaving a place.
- iOS monitors at most 20 regions per app. The app monitors the 20 nearest places that have open
  tasks with location alarms, and recomputes that set on significant location changes.
- Location alarms are iOS-only, and only the iPhone fires them, so an iPad beside it doesn't
  repeat them. Other clients show them but never fire them.
- Watching uses `CLMonitor`, under a fixed name so iOS keeps the places across launches and
  relaunches the app in the background to report a crossing. The app holds a `CLServiceSession`
  for Always access while there's a place to watch, and stops location services when there isn't.
- The app remembers whether the phone was last inside each place. The first reading for a place
  only records that, so a place added while you're already there doesn't announce an arrival.
- The notification says "Arrived at Shop" or "Left Home", and offers Mark as Done only: a location
  alarm has no time to snooze to.
- Alarms on tasks the active focus profile hides don't fire. Unlike timed alarms, they aren't
  delivered later, because the crossing has passed.
- The simulator reports geographic conditions as unsupported, so location alarms can only be
  tested on a device.

## Focus profiles and filters

A **focus profile** is a named set of hidden categories, with a setting to notify when it becomes
active. Profiles are stored on the server and sync like tasks, and you edit them in the app on any
device.

Each iOS Focus (Work, Driving, Personal, and so on) can have a filter, set up in iOS Settings, that
applies one profile.

- The filter is a `SetFocusFilterIntent` with a single parameter: the focus profile, as an
  `AppEntity`.
- `suggestedFocusFilters(for:)` offers one filter per profile, so linking a Focus to a profile is
  one tap. The suggestion context doesn't say which Focus is being set up, so the app can't pick
  the profile whose name matches.
- When a Focus turns on or off, iOS calls the intent's `perform()`, with no profile when it turns
  off. The app writes the active profile ID to the App Group, reloads the widget timelines, and
  sends the active profile ID to the Watch over WatchConnectivity.
- The profile's hidden categories, and their descendants, are removed from the app, the widgets
  (including CarPlay), the complications and Siri results. Today's subtitle names the active
  profile, so a shorter list isn't a mystery.
- Alarms in hidden categories are held back while the profile is active. When it ends, the ones
  that came due meanwhile are delivered straight away, unless the next profile hides them too.
- If the profile has `notify_on_activate` set, the app posts "N tasks for Today in <visible
  categories>" when the Focus turns on. N counts only visible tasks.

### Why profiles live on the server

iOS shares Focus modes across devices, but not each app's Focus filter settings, which stay on the
device where you set them up. With the hidden categories stored in the filter itself, a new device
would start empty, and reinstalling the app would probably lose them too.

With profiles on the server, the only thing stored on the device is the link from each Focus to a
profile. That has to be set once per device in iOS Settings. The categories each profile hides are
restored automatically on a new device or after a reinstall.

Whether iOS keeps the Focus-to-profile link across a reinstall isn't confirmed. Test it in phase 3.
Developer forum posts also report `perform()` not being called on some iOS 18 betas and on macOS
26.5, so test Focus changes early on the target OS versions.
