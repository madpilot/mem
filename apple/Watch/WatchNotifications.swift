import MemKit
import UserNotifications

/// The Watch's own alarm notifications, so reminders fire when the phone is out of range. They
/// share the phone's identifiers, so watchOS can show an alarm both devices scheduled once.
@MainActor
final class WatchNotifications: NSObject, UNUserNotificationCenterDelegate {
    private let center = UNUserNotificationCenter.current()
    private weak var model: WatchModel?
    /// What was scheduled last, so an unchanged schedule doesn't touch the notification center.
    private var scheduled: [String] = []

    init(model: WatchModel) {
        self.model = model
        super.init()
        center.delegate = self
        // No Snooze Until…: the Watch has no picker for it to open.
        center.setNotificationCategories(AlarmNotifications.categories(customSnooze: false))
    }

    func requestAuthorization() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
    }

    /// Replaces the pending alarm notifications with `alarms`. Synchronous, so a later reload's
    /// schedule can't interleave with this one.
    func schedule(_ alarms: [ScheduledAlarm]) {
        let ids = alarms.map(\.id)
        guard ids != scheduled else { return }
        scheduled = ids
        center.removeAllPendingNotificationRequests()
        for alarm in alarms {
            center.add(AlarmNotifications.request(for: alarm))
        }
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
        await model.handleAlarmAction(action, alarmId: alarmId, taskId: taskId)
    }
}
