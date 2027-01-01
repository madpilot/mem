import Foundation

/// How a realtime stream connection ended.
public enum StreamEnd: Equatable, Sendable {
    /// Closed with 4001, or refused with 401: refresh the access token and reconnect.
    /// `connected` says whether the server's first message arrived.
    case expired(connected: Bool)
    /// Closed with 4003, or refused with 403: the grant is gone. Don't reconnect.
    case revoked
    /// Anything else, such as a lost network or 4029. `connected` says whether the server's
    /// first message arrived, which resets the backoff.
    case dropped(connected: Bool)
}

/// Opens `/v1/changes/stream` and reports each sequence number the server announces.
public protocol ChangeStreamConnector: Sendable {
    func run(accessToken: String, onChanged: @escaping @Sendable (String) async -> Void) async
        -> StreamEnd
}

/// Keeps the local store current while the app is in the foreground: over the realtime stream,
/// or by polling when the stream is down or Low Power Mode is on.
public struct LiveUpdates: Sendable {
    public typealias Sleep = @Sendable (Duration) async throws -> Void

    public static let pollInterval: Duration = .seconds(60)

    private let connector: any ChangeStreamConnector
    private let session: AuthSession
    private let store: MemStore
    private let sync: @Sendable () async -> Void
    private let sleep: Sleep
    private let jitter: @Sendable () -> Double

    public init(
        connector: any ChangeStreamConnector,
        session: AuthSession,
        store: MemStore,
        sync: @escaping @Sendable () async -> Void,
        sleep: @escaping Sleep = { try await Task.sleep(for: $0) },
        jitter: @escaping @Sendable () -> Double = { Double.random(in: 0.5...1) }
    ) {
        self.connector = connector
        self.session = session
        self.store = store
        self.sync = sync
        self.sleep = sleep
        self.jitter = jitter
    }

    /// Syncs every minute until cancelled.
    public func poll() async {
        while !Task.isCancelled {
            await sync()
            do { try await sleep(Self.pollInterval) } catch { return }
        }
    }

    /// Holds the stream open until cancelled, or until the grant is revoked or the user is signed
    /// out. Returns why it stopped.
    @discardableResult
    public func stream() async -> StreamEnd {
        var failures = 0
        while !Task.isCancelled {
            let token: String
            do {
                token = try await session.accessToken()
            } catch AuthError.signedOut {
                return .revoked
            } catch {
                failures += 1
                if await !wait(after: failures) { return .dropped(connected: false) }
                continue
            }
            let end = await connector.run(accessToken: token) { seq in
                if Self.isAhead(seq, of: (try? store.cursor()) ?? "0") {
                    await sync()
                }
            }
            switch end {
            case .revoked:
                return .revoked
            case .expired(let connected):
                try? await session.invalidateAccessToken()
                // Expiring mid-connection is routine: the socket lasts as long as the token. A
                // fresh token refused at once is not, and retrying it straight away would spin.
                if connected {
                    failures = 0
                } else {
                    failures += 1
                    if await !wait(after: failures) { return .dropped(connected: false) }
                }
            case .dropped(let connected):
                failures = connected ? 1 : failures + 1
                // Writes made while the socket was down are picked up here rather than waiting
                // for the next change announcement.
                await sync()
                if await !wait(after: failures) { return .dropped(connected: false) }
            }
        }
        return .dropped(connected: false)
    }

    /// Sleeps before reconnect attempt `failures`. Returns false if cancelled.
    private func wait(after failures: Int) async -> Bool {
        do {
            try await sleep(Self.backoff(failures: failures, jitter: jitter()))
            return true
        } catch {
            return false
        }
    }

    /// 1, 2, 4 … seconds, capped at 60, scaled by `jitter` so clients that dropped together don't
    /// reconnect together.
    static func backoff(failures: Int, jitter: Double) -> Duration {
        let exponent = min(max(failures - 1, 0), 6)
        let seconds = min(pow(2, Double(exponent)), 60)
        return .milliseconds(Int(seconds * jitter * 1000))
    }

    /// Sequence numbers are decimal strings of a bigint, so compare by length first.
    static func isAhead(_ seq: String, of cursor: String) -> Bool {
        seq.count == cursor.count ? seq > cursor : seq.count > cursor.count
    }
}
