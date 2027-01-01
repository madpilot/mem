import Foundation
import UserNotifications

/// The local notifications for alarms, built the same way on every device. The phone and the
/// Watch both schedule them with the same identifiers, which is how watchOS recognises the same
/// alarm arriving from both and shows it once.
public enum AlarmNotifications {
    public static let category = "alarm"
    /// Location alarms can't be snoozed: they have no time to move.
    public static let locationCategory = "location"
    public static let doneAction = "done"
    /// Opens the app to pick a time. Only where there's a picker to open.
    public static let customSnoozeAction = "snooze.custom"

    public static func request(for alarm: ScheduledAlarm) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = alarm.task.title
        if let notes = alarm.task.notes, !notes.isEmpty {
            content.body = notes
        }
        content.sound = .default
        content.categoryIdentifier = category
        content.userInfo = ["alarmId": alarm.alarmId, "taskId": alarm.task.id]
        // Until AlarmKit takes them over, priority alarms at least get past notification summaries
        // and most Focus modes.
        content.interruptionLevel = alarm.isPriority ? .timeSensitive : .active
        var components = Calendar.current.dateComponents(
            [.year, .month, .day, .hour, .minute, .second], from: alarm.fireDate)
        // Without a zone, the system reads the components in the device's zone, which can differ
        // from the one chosen in Settings.
        components.timeZone = Calendar.current.timeZone
        return UNNotificationRequest(
            identifier: alarm.id, content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
    }

    /// Mark as Done and the snoozes, plus Snooze Until… where `customSnooze` is set.
    public static func categories(customSnooze: Bool) -> Set<UNNotificationCategory> {
        let snoozes: [(SnoozeOption, String)] = [
            (.fiveMinutes, "Snooze 5 Minutes"), (.fifteenMinutes, "Snooze 15 Minutes"),
            (.oneHour, "Snooze 1 Hour"), (.tomorrowMorning, "Snooze Until Tomorrow Morning"),
        ]
        var actions =
            [UNNotificationAction(identifier: doneAction, title: "Mark as Done")]
            + snoozes.map { UNNotificationAction(identifier: $0.rawValue, title: $1) }
        if customSnooze {
            actions.append(
                UNNotificationAction(
                    identifier: customSnoozeAction, title: "Snooze Until…", options: .foreground))
        }
        return [
            UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: []),
            UNNotificationCategory(
                identifier: locationCategory,
                actions: [UNNotificationAction(identifier: doneAction, title: "Mark as Done")],
                intentIdentifiers: []),
        ]
    }
}
