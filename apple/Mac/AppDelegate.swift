import AppKit
import MemKit
import MemUI

/// Receives the APNs token and silent pushes, which SwiftUI has no hooks for, keeps the app
/// running once its window closes, and owns the global quick add shortcut.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    /// Set by the app once its model exists.
    var model: AppModel? {
        didSet {
            // The window hands the model over each time it appears; one panel is enough.
            if let model, panel == nil { panel = QuickAddPanel(model: model) }
        }
    }
    private var panel: QuickAddPanel?
    private lazy var hotKey = GlobalHotKey { [weak self] in self?.panel?.toggle() }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Silent pushes need no permission prompt, unlike alerts.
        NSApplication.shared.registerForRemoteNotifications()
        hotKey.register(Preferences.shared.quickAddHotKey)
        // Settings records a new shortcut into the preferences; take it up straight away.
        NotificationCenter.default.addObserver(
            forName: UserDefaults.didChangeNotification, object: Preferences.shared.defaults,
            queue: .main
        ) { [weak self] _ in
            // Discarded explicitly: older compilers read the Bool as the closure's result.
            MainActor.assumeIsolated {
                _ = self?.hotKey.register(Preferences.shared.quickAddHotKey)
            }
        }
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
