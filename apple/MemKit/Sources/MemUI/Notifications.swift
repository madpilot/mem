import MemKit
import UserNotifications

/// Keeps the pending local notifications in step with the synced alarms, and handles the actions
/// on them.
@MainActor
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let category = "alarm"
    /// Location alarms can't be snoozed: they have no time to move.
    static let locationCategory = "location"
    static let doneAction = "done"
    static let customSnoozeAction = "snooze.custom"

    private let center = UNUserNotificationCenter.current()
    private weak var model: AppModel?
    /// What was scheduled last, so an unchanged schedule doesn't touch the notification center.
    private var scheduled: [String] = []

    init(model: AppModel) {
        self.model = model
        super.init()
        center.delegate = self
        center.setNotificationCategories([
            Self.alarmCategory(),
            UNNotificationCategory(
                identifier: Self.locationCategory,
                actions: [UNNotificationAction(identifier: Self.doneAction, title: "Mark as Done")],
                intentIdentifiers: []),
        ])
    }

    func requestAuthorization() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }

    /// Replaces the pending alarm notifications with `alarms`.
    ///
    /// Synchronous on purpose: awaiting each add would let a later reload's schedule interleave
    /// with this one, and an older schedule could land last.
    func schedule(_ alarms: [ScheduledAlarm]) {
        let ids = alarms.map(\.id)
        guard ids != scheduled else { return }
        scheduled = ids
        // Every alarm is rescheduled, not just the changed ones: there are at most 64, and
        // working out a diff against the pending list costs more than it saves.
        center.removeAllPendingNotificationRequests()
        for alarm in alarms {
            center.add(Self.request(for: alarm))
        }
    }

    /// Shows `alarms` straight away, such as those a focus profile held back.
    func deliver(_ alarms: [ScheduledAlarm]) {
        for alarm in alarms {
            let request = Self.request(for: alarm)
            center.add(
                UNNotificationRequest(
                    identifier: request.identifier, content: request.content, trigger: nil))
        }
    }

    /// Announces location alarms set off by arriving at or leaving a place.
    func deliver(_ firings: [LocationFiring]) {
        for firing in firings {
            let content = UNMutableNotificationContent()
            content.title = firing.task.title
            content.body =
                firing.crossing == .arrived
                ? "Arrived at \(firing.place.name)" : "Left \(firing.place.name)"
            content.sound = .default
            content.categoryIdentifier = Self.locationCategory
            content.userInfo = ["alarmId": firing.alarmId, "taskId": firing.task.id]
            center.add(
                UNNotificationRequest(
                    identifier: "\(firing.alarmId)@\(Date().timeIntervalSince1970)",
                    content: content, trigger: nil))
        }
    }

    /// Shows a notification that isn't an alarm, such as the Today summary when a Focus starts.
    func post(title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        center.add(
            UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }

    static func request(for alarm: ScheduledAlarm) -> UNNotificationRequest {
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
        // Without a zone, iOS reads the components in the phone's zone, which can differ from the
        // one chosen in Settings.
        components.timeZone = Calendar.current.timeZone
        return UNNotificationRequest(
            identifier: alarm.id, content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
    }

    private static func alarmCategory() -> UNNotificationCategory {
        let snoozes: [(SnoozeOption, String)] = [
            (.fiveMinutes, "Snooze 5 Minutes"), (.fifteenMinutes, "Snooze 15 Minutes"),
            (.oneHour, "Snooze 1 Hour"), (.tomorrowMorning, "Snooze Until Tomorrow Morning"),
        ]
        let actions =
            [UNNotificationAction(identifier: doneAction, title: "Mark as Done")]
            + snoozes.map { UNNotificationAction(identifier: $0.rawValue, title: $1) }
            + [
                UNNotificationAction(
                    identifier: customSnoozeAction, title: "Snooze Until…", options: .foreground)
            ]
        return UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [])
    }

    // MARK: UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        let info = response.notification.request.content.userInfo
        guard let alarmId = info["alarmId"] as? String, let taskId = info["taskId"] as? String
        else { return }
        let action = response.actionIdentifier
        guard let model = await model else { return }
        await model.whileAwake {
            model.handleAlarmAction(action, alarmId: alarmId, taskId: taskId)
            // A background action gets a few seconds to run; sync now so the other devices hear.
            await model.sync()
        }
    }
}
