# Notifications and alarms

## Alarm kinds

A task has zero or more alarms. Each alarm is one of:

| Kind | Fires | Example |
| --- | --- | --- |
| Absolute | At a set date and time, floating or instant | "3pm Friday" |
| Relative | At an offset from the do date or the deadline | "15 minutes before the deadline" |
| Location | On arriving at or leaving a place | "When I leave Home" |

A relative alarm on a date-only anchor uses 09:00 local time as the anchor time.

Any alarm can be a **priority alarm**.

## Where alarms fire

Each device schedules its own notifications from the alarms it has synced. The server never sends a
visible notification.

| Device | How alarms fire |
| --- | --- |
| iPhone | `UNUserNotificationCenter` for normal alarms. AlarmKit for priority alarms. `CLMonitor` for location alarms. |
| Watch | Mirrors iPhone notifications through the system. Schedules nothing itself. |
| Electron | Keeps an in-memory schedule while the app runs, and posts system notifications. |
| Web, CLI, MCP | No alarms. |

Rejected: visible notifications pushed from the server through APNs. That needs a network
connection at the moment the alarm is due, and an alarm that depends on the network isn't
reliable.

The cost of local scheduling is that the iPhone and the Electron app can both fire for the same
alarm. That's acceptable: they're often in different places, and dismissing or snoozing on one
syncs to the other.

## Priority alarms

Priority alarms use AlarmKit (iOS 26). AlarmKit alarms sound through silent mode and Focus after a
one-time permission prompt.

Rejected: Critical Alerts. They need an entitlement that Apple grants only for health, safety and
security apps, which a todo app won't get.

On Electron, a priority alarm is an ordinary notification marked urgent where the OS supports it.

## Snooze

Snooze is synced state, not a device-only reschedule. Snoozing sets `alarms.snoozed_until`, which
syncs, so every device reschedules or cancels to match.

The options are 5 minutes, 15 minutes, 1 hour, tomorrow morning (09:00 local) and a custom time.
The iPhone offers them as notification actions, and the custom time opens the app.

## Location reminders

- You define named **places**, each an address with a radius. Places sync.
- A location alarm fires on arriving at or leaving a place.
- iOS monitors at most 20 regions per app. The app monitors the 20 nearest places that have open
  tasks with location alarms, and recomputes that set on significant location changes.
- Location alarms are iOS-only. Other clients show them but never fire them.

## Focus filters

Each iOS Focus (Work, Personal, and so on) can have a filter, set up in iOS Settings, that hides
chosen categories and their descendants.

- The filter is a `SetFocusFilterIntent` with a multi-select category parameter.
- When a Focus turns on or off, iOS calls the intent's `perform()`. The app writes the active set of
  hidden categories to the App Group and reloads widget and complication timelines.
- Hidden categories are removed from the app, the widget, the complications and Siri results.
  Alarms in hidden categories are held back while the Focus is on.
- The filter has an optional setting to notify on transition. When it's on and the Focus turns on,
  the app posts "N tasks for Today in <visible categories>", where N counts only visible tasks.

The configuration lives on the device, where iOS stores it, and doesn't sync.
