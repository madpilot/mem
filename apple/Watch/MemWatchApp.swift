import MemKit
import SwiftUI
import WatchKit

/// Receives the APNs token and silent pushes, which SwiftUI has no hooks for. It owns the model,
/// because a silent push can launch the app in the background without building any scene.
final class WatchAppDelegate: NSObject, WKApplicationDelegate {
    let model = WatchModel.live()

    func applicationDidFinishLaunching() {
        // Silent pushes need no permission prompt, unlike alerts.
        WKApplication.shared().registerForRemoteNotifications()
    }

    func didRegisterForRemoteNotifications(withDeviceToken deviceToken: Data) {
        Task { await model.registerForPushes(token: deviceToken) }
    }

    func didReceiveRemoteNotification(
        _ userInfo: [AnyHashable: Any]
    ) async -> WKBackgroundFetchResult {
        await model.sync()
        return model.syncError == nil ? .newData : .failed
    }
}

@main
struct MemWatchApp: App {
    @WKApplicationDelegateAdaptor private var delegate: WatchAppDelegate
    @Environment(\.scenePhase) private var scenePhase

    private var model: WatchModel { delegate.model }

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                if model.isSignedIn {
                    WatchTodayView()
                } else {
                    WatchSignInView()
                }
            }
            .environment(model)
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                Task { await model.sync() }
            case .background:
                model.scheduleRefresh()
            default:
                break
            }
        }
        .backgroundTask(.appRefresh) { _ in
            await model.sync()
            await model.scheduleRefresh()
        }
    }
}

/// Today, with a checkbox on each task and a button to add one by voice.
struct WatchTodayView: View {
    @Environment(WatchModel.self) private var model

    var body: some View {
        List {
            ForEach(model.today) { entry in
                Button {
                    model.complete(entry.task)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "circle")
                            .foregroundStyle(WatchPriority.color(entry.task.priority))
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.task.title)
                                .lineLimit(2)
                            if entry.overdue {
                                Text("Overdue")
                                    .font(.caption2)
                                    .foregroundStyle(.red)
                            }
                        }
                    }
                }
                .accessibilityLabel("Mark \(entry.task.title) as done")
            }
            if let error = model.syncError {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .overlay {
            if model.today.isEmpty {
                ContentUnavailableView("Nothing for today", systemImage: "sun.max")
            }
        }
        .navigationTitle(model.focus.profile.map { "Today · \($0.name)" } ?? "Today")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                TextFieldLink(prompt: Text("New task")) {
                    Label("Add Task", systemImage: "plus")
                } onSubmit: { text in
                    model.add(text)
                }
            }
        }
    }
}

struct WatchSignInView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: "iphone")
                    .font(.title2)
                    .foregroundStyle(WatchPriority.accent)
                Text("Sign in from your iPhone")
                    .font(.headline)
                Text("Open mem on your iPhone, then choose Sign In on Apple Watch in Settings.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .navigationTitle("mem")
    }
}

// The Watch can't link MemUI, which is SwiftUI for the phone and Mac, so these repeat its values.
enum WatchPriority {
    static let accent = Color(red: 0.05, green: 0.55, blue: 0.52)

    static func color(_ priority: Int) -> Color {
        switch priority {
        case 1: .red
        case 2: .orange
        case 3: .blue
        default: .gray
        }
    }
}
