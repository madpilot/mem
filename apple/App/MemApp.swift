import BackgroundTasks
import SwiftUI

@main
struct MemApp: App {
    static let refreshTask = "com.madpilot.mem.refresh"

    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var model = AppModel.live()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .onAppear { delegate.model = model }
                .onReceive(
                    NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)
                ) { _ in
                    if scenePhase == .active {
                        model.startLiveUpdates()
                    }
                }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                model.startLiveUpdates()
                Task { await model.sync() }
            case .background:
                // iOS suspends the app shortly after this, which would leave the socket dead.
                model.stopLiveUpdates()
                Self.scheduleRefresh()
            default:
                break
            }
        }
        .backgroundTask(.appRefresh(Self.refreshTask)) {
            Self.scheduleRefresh()
            await model.sync()
        }
    }

    /// Asks for the next background refresh. iOS decides when, based on how the app is used.
    nonisolated static func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTask)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}
