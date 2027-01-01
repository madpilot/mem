import AuthenticationServices
import Foundation
import MemKit
import Observation

/// The app's state: who's signed in, the local store, and what the screens show.
@MainActor
@Observable
final class AppModel {
    /// Opens a browser sign-in at a URL and returns the URL it redirected to.
    typealias Authenticate = (URL) async throws -> URL

    enum Phase: Equatable {
        case signedOut
        case signedIn
    }

    private(set) var phase: Phase
    private(set) var today: [TodayEntry] = []
    private(set) var outline: [OutlineRow] = []
    private(set) var isSyncing = false
    /// Something the user should know about, such as the server being unreachable.
    var notice: String?

    let store: MemStore
    let parser: TaskParser?
    private let preferences: Preferences
    private let tokens: any TokenStore
    private var session: AuthSession?
    private var engine: SyncEngine?
    private var server: URL?
    private var live: Task<Void, Never>?

    init(
        store: MemStore, parser: TaskParser?, preferences: Preferences, tokens: any TokenStore,
        demo: Bool = false
    ) {
        self.store = store
        self.parser = parser
        self.preferences = preferences
        self.tokens = tokens
        phase = demo ? .signedIn : .signedOut
        if !demo, let server = preferences.server, (try? tokens.load()) != nil {
            connect(to: server)
            phase = .signedIn
        }
        reload()
    }

    static func live() -> AppModel {
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-demo") {
                return demo()
            }
        #endif
        let preferences = Preferences.shared
        let clock = HybridClock(nodeId: preferences.nodeId)
        do {
            let store = try MemStore(url: try Preferences.storeURL(), clock: clock)
            return AppModel(
                store: store, parser: try? TaskParser(), preferences: preferences,
                tokens: KeychainTokenStore())
        } catch {
            // The store is the app: without it there's nothing to show.
            fatalError("Couldn't open the local store: \(error)")
        }
    }

    var categories: [String: CategoryItem] {
        Dictionary(uniqueKeysWithValues: outline.map { ($0.id, $0.category) })
    }

    // MARK: Signing in

    func signIn(server: URL, authenticate: Authenticate) async {
        notice = nil
        let client = OAuthClient(server: server)
        let pkce = PKCE.random()
        let state = PKCE.random().verifier
        do {
            let callback = try await authenticate(client.authorizationURL(pkce: pkce, state: state))
            let code = try client.code(from: callback, state: state)
            let session = AuthSession(client: client, store: tokens)
            try await session.signIn(code: code, pkce: pkce)
            // Another server's rows and cursor mean nothing here.
            if preferences.server != server {
                try store.reset()
            }
            preferences.server = server
            connect(to: server)
            phase = .signedIn
            reload()
            await sync()
            startLiveUpdates()
        } catch ASWebAuthenticationSessionError.canceledLogin {
            return
        } catch {
            notice = Self.describe(error)
        }
    }

    func signOut() {
        stopLiveUpdates()
        try? tokens.clear()
        session = nil
        engine = nil
        phase = .signedOut
    }

    private func connect(to server: URL) {
        let session = AuthSession(client: OAuthClient(server: server), store: tokens)
        let transport = HTTPSyncTransport(baseURL: server) { try await session.accessToken() }
        self.server = server
        self.session = session
        engine = SyncEngine(store: store, transport: transport)
    }

    // MARK: Live updates

    /// Streams changes in the foreground, or polls in Low Power Mode, where a socket held open
    /// costs more battery than a request a minute.
    func startLiveUpdates(lowPower: Bool = ProcessInfo.processInfo.isLowPowerModeEnabled) {
        stopLiveUpdates()
        guard let server, let session else { return }
        let updates = LiveUpdates(
            connector: WebSocketConnector(server: server), session: session, store: store,
            sync: { [weak self] in await self?.sync() })
        live = Task { [weak self] in
            if lowPower {
                await updates.poll()
            } else if await updates.stream() == .revoked, !Task.isCancelled {
                self?.signOut()
                self?.notice = "Your session ended. Sign in again."
            }
        }
    }

    func stopLiveUpdates() {
        live?.cancel()
        live = nil
    }

    // MARK: Syncing

    func sync() async {
        guard let engine, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            try await syncRetryingUnauthorized(engine)
            notice = nil
        } catch SyncError.unauthorized {
            signOut()
            notice = "Your session ended. Sign in again."
        } catch {
            notice = Self.describe(error)
        }
        reload()
    }

    /// A 401 usually means the access token expired early or was revoked. One refresh tells
    /// those apart: if the refresh fails too, the grant is gone.
    private func syncRetryingUnauthorized(_ engine: SyncEngine) async throws {
        do {
            _ = try await engine.sync()
        } catch SyncError.unauthorized {
            try await session?.invalidateAccessToken()
            _ = try await engine.sync()
        }
    }

    func reload() {
        do {
            today = try store.today()
            outline = Today.outline(try store.categories())
        } catch {
            notice = Self.describe(error)
        }
    }

    // MARK: Tasks

    func preview(_ text: String) -> TaskDraft? {
        guard let parser, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        return try? parser.parse(
            text, now: Date(), timeZone: TimeZone.current.identifier,
            categories: outline.map { ParserCategory(id: $0.id, name: $0.category.name) })
    }

    func add(_ text: String) {
        perform {
            if let draft = preview(text) {
                try store.addTask(draft)
            } else {
                // Without the parser, the server reads the text when it syncs.
                try store.addUnparsedTask(text, enteredAt: Date(), timeZone: .current)
            }
        }
    }

    func toggle(_ task: TaskItem) {
        perform {
            if task.isCompleted {
                try store.reopen(taskId: task.id)
            } else {
                try store.complete(taskId: task.id)
            }
        }
    }

    func delete(_ task: TaskItem) {
        perform { try store.delete(.task, id: task.id) }
    }

    func openTasks(in category: CategoryItem) -> [TaskItem] {
        (try? store.openTasks(inCategory: category.id)) ?? []
    }

    /// Writes locally, shows the result straight away, then syncs it.
    private func perform(_ write: () throws -> Void) {
        do {
            try write()
        } catch {
            notice = Self.describe(error)
        }
        reload()
        Task { await sync() }
    }

    static func describe(_ error: any Error) -> String {
        switch error {
        case AuthError.signedOut:
            return "Your session ended. Sign in again."
        case AuthError.refused(let reason):
            return reason
        case AuthError.unavailable, SyncError.unavailable:
            return "Can't reach the server. Changes are saved and will sync later."
        case SyncError.rejected(let reason):
            return "The server refused a change: \(reason)"
        default:
            return error.localizedDescription
        }
    }
}
