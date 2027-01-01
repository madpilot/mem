import AppIntents
import BackgroundTasks
import MemKit
import MemUI
import SwiftUI

@main
struct MemApp: App {
    static let refreshTask = "au.id.eftos.myles.mem.refresh"

    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Appearance.key) private var appearance = Appearance.system

    init() {
        let model = AppModel.live()
        _model = State(initialValue: model)
        // The Focus filter and Siri run in this process and act through the same model, so what
        // they change shows straight away.
        AppDependencyManager.shared.add(dependency: model)
        // Siri offers Today's tasks by name in "Mark … as done" and "Snooze …".
        model.todayChanged = { MemShortcuts.updateAppShortcutParameters() }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .onAppear {
                    delegate.model = model
                    Appearance.apply(appearance)
                }
                .onChange(of: appearance) { _, value in Appearance.apply(value) }
                .onReceive(
                    NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)
                ) { _ in model.checkTimeZone() }
                .onReceive(
                    NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)
                ) { _ in
                    if scenePhase == .active {
                        model.startLiveUpdates()
                    }
                }
        }
        .commands { MemCommands(model: model) }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                model.checkTimeZone()
                MemStore.resume()
                model.startLiveUpdates()
                Task { await model.sync() }
            case .background:
                // iOS suspends the app shortly after this, which would leave the socket dead.
                model.stopLiveUpdates()
                Self.scheduleRefresh()
                MemStore.suspend()
            default:
                break
            }
        }
        .backgroundTask(.appRefresh(Self.refreshTask)) {
            Self.scheduleRefresh()
            await model.whileAwake { await model.sync() }
        }
    }

    /// Asks for the next background refresh. iOS decides when, based on how the app is used.
    nonisolated static func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTask)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}
