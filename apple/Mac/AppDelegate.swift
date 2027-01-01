import AppKit
import MemKit
import MemUI

/// Receives the APNs token and silent pushes, which SwiftUI has no hooks for, and keeps the app
/// running once its window closes.
final class AppDelegate: NSObject, NSApplicationDelegate {
    /// Set by the app once its model exists.
    var model: AppModel?

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Silent pushes need no permission prompt, unlike alerts.
        NSApplication.shared.registerForRemoteNotifications()
    }

    func application(
        _ application: NSApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { await model?.registerForPushes(token: deviceToken) }
    }

    func application(
        _ application: NSApplication, didReceiveRemoteNotification userInfo: [String: Any]
    ) {
        Task { await model?.sync() }
    }

    // A Window scene quits the app with its window. Staying open keeps reminders firing and the
    // menu bar's New Task ready, as Mail and Reminders do.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }
}
