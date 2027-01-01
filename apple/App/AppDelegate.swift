import MemKit
import MemUI
import UIKit

/// Receives the APNs token and silent pushes, which SwiftUI has no hooks for.
final class AppDelegate: NSObject, UIApplicationDelegate {
    /// Set by the app once its model exists.
    var model: AppModel?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Silent pushes need no permission prompt, unlike alerts.
        application.registerForRemoteNotifications()
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { await model?.registerForPushes(token: deviceToken) }
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any]
    ) async -> UIBackgroundFetchResult {
        guard let model else { return .noData }
        return await model.whileAwake { await model.sync() } ? .newData : .failed
    }
}
