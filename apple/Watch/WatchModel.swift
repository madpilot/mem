import MemKit
import Observation
import WatchConnectivity
import WatchKit
import WidgetKit

/// The Watch's state. It keeps its own store and syncs straight with the server, using tokens the
/// phone signed in for it, or through the phone when it has no network.
@MainActor
@Observable
final class WatchModel: NSObject, WCSessionDelegate {
    private(set) var isSignedIn = false
    private(set) var today: [TodayEntry] = []
    private(set) var focus = Focus.none
    private(set) var isSyncing = false
    /// Why the last sync failed, or `nil` if it worked.
    private(set) var syncError: String?

    @ObservationIgnored private let store: MemStore
    @ObservationIgnored private let preferences: Preferences
    @ObservationIgnored private let tokens: any TokenStore
    @ObservationIgnored private var engine: SyncEngine?
    @ObservationIgnored private var server: URL?
    @ObservationIgnored private var session: AuthSession?
    @ObservationIgnored private var pushToken: Data?

    init(store: MemStore, preferences: Preferences, tokens: any TokenStore) {
        self.store = store
        self.preferences = preferences
        self.tokens = tokens
        super.init()
        if let server = preferences.server, (try? tokens.load()) != nil {
            connect(to: server)
        }
        reload()
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    static func live() -> WatchModel {
        // An App Group container is per device, so this is the Watch's own store and settings,
        // shared only with its complications.
        let preferences = Preferences.shared
        do {
            let store = try MemStore(
                url: try Preferences.storeURL(), clock: HybridClock(nodeId: preferences.nodeId))
            return WatchModel(store: store, preferences: preferences, tokens: KeychainTokenStore())
        } catch {
            // The store is the app: without it there's nothing to show.
            fatalError("Couldn't open the local store: \(error)")
        }
    }

    private func connect(to server: URL) {
        let session = AuthSession(
            client: OAuthClient(server: server, clientId: WatchMessages.clientId), store: tokens)
        let direct = HTTPSyncTransport(baseURL: server) { try await session.accessToken() }
        let transport = FallbackSyncTransport(primary: direct) {
            WCSession.default.isReachable ? RelayedSyncTransport(send: Self.sendToPhone) : nil
        }
        engine = SyncEngine(store: store, transport: transport)
        self.server = server
        self.session = session
        isSignedIn = true
        if let pushToken {
            Task { await registerForPushes(token: pushToken) }
        }
    }

    private static func sendToPhone(_ data: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            WCSession.default.sendMessageData(
                data, replyHandler: { continuation.resume(returning: $0) },
                errorHandler: { continuation.resume(throwing: $0) })
        }
    }

    func reload() {
        focus = (try? store.focus(profileId: preferences.activeFocusProfileId)) ?? .none
        let previous = today
        today = (try? store.today(focus: focus)) ?? []
        if today != previous {
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    func sync() async {
        guard let engine, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            _ = try await engine.sync()
            syncError = nil
        } catch AuthError.signedOut {
            // The grant was revoked or expired: the phone has to sign the Watch in again.
            try? tokens.clear()
            self.engine = nil
            session = nil
            preferences.deviceId = nil
            isSignedIn = false
        } catch {
            syncError = "Couldn't reach the server."
        }
        reload()
    }

    func complete(_ task: TaskItem) {
        try? store.complete(taskId: task.id)
        reload()
        Task { await sync() }
    }

    /// Saves dictated or typed text for the server to parse: the Watch has no JavaScriptCore to
    /// run the parser.
    func add(_ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        try? store.addUnparsedTask(text, enteredAt: Date(), timeZone: .current)
        reload()
        Task { await sync() }
    }

    /// Asks watchOS to wake the app in about half an hour, so complications and Today stay fresh.
    func scheduleRefresh() {
        WKApplication.shared().scheduleBackgroundRefresh(
            withPreferredDate: Date().addingTimeInterval(30 * 60), userInfo: nil
        ) { _ in }
    }

    /// Registers the Watch for silent pushes, as the phone does. Run on every launch: watchOS can
    /// change the token, and registering again ties the device to the current grant.
    func registerForPushes(token: Data) async {
        pushToken = token
        guard let server, let session else { return }
        let registrar = DeviceRegistrar(server: server, platform: .watchos) {
            try await session.accessToken()
        }
        #if DEBUG
            let environment = APNsEnvironment.sandbox
        #else
            let environment = APNsEnvironment.production
        #endif
        // Without a registration the Watch still syncs when it opens and on background refresh.
        if let id = try? await registrar.register(token: token, environment: environment) {
            preferences.deviceId = id
        }
    }

    private func signIn(_ message: WatchMessages.SignIn) async {
        // Another server's rows and cursor mean nothing here.
        if preferences.server != message.server {
            try? store.reset()
        }
        try? tokens.save(message.tokens)
        preferences.server = message.server
        connect(to: message.server)
        await sync()
    }

    private func applyFocus(_ profileId: String?) {
        preferences.activeFocusProfileId = profileId
        reload()
    }

    // MARK: WCSessionDelegate

    nonisolated func session(
        _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState,
        error: (any Error)?
    ) {
        guard let profileId = WatchMessages.focusProfileId(from: session.receivedApplicationContext)
        else { return }
        Task { @MainActor in applyFocus(profileId) }
    }

    nonisolated func session(
        _ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]
    ) {
        guard let message = WatchMessages.signIn(from: userInfo) else { return }
        Task { @MainActor in await signIn(message) }
    }

    nonisolated func session(
        _ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]
    ) {
        guard let profileId = WatchMessages.focusProfileId(from: applicationContext) else {
            return
        }
        Task { @MainActor in applyFocus(profileId) }
    }
}
