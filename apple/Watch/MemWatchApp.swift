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
    @State private var path = NavigationPath()

    private var model: WatchModel { delegate.model }

    var body: some Scene {
        WindowGroup {
            NavigationStack(path: $path) {
                if model.isSignedIn {
                    WatchHomeView()
                } else {
                    WatchSignInView()
                }
            }
            .environment(model)
            .onOpenURL { url in
                if url == WatchList.todayURL {
                    path = NavigationPath([WatchList.today])
                }
            }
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
