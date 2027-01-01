import AppIntents
import MemKit
import MemUI
import SwiftUI

@main
struct MemMacApp: App {
    @NSApplicationDelegateAdaptor private var delegate: AppDelegate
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
        // One window: what's open and selected lives in the model, which a second window would
        // share.
        Window("mem", id: "main") {
            RootView()
                .environment(model)
                .frame(minWidth: 760, minHeight: 480)
                .onAppear {
                    delegate.model = model
                    Appearance.apply(appearance)
                }
                .onChange(of: appearance) { _, value in Appearance.apply(value) }
                .onReceive(
                    NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)
                ) { _ in model.checkTimeZone() }
        }
        .commands { MemCommands(model: model) }
        // Room for the sidebar, the list and the inspector side by side.
        .defaultSize(width: 1180, height: 760)
        .onChange(of: scenePhase) { _, phase in
            // A Mac app isn't suspended in the background, so the socket stays open until the
            // app quits.
            if phase == .active {
                model.checkTimeZone()
                model.startLiveUpdates()
                Task { await model.sync() }
            }
        }

        Settings {
            NavigationStack {
                SettingsView()
            }
            .environment(model)
            .formStyle(.grouped)
            .frame(width: 480, height: 600)
        }
    }
}
