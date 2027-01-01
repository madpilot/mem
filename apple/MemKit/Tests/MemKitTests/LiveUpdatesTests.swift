import Foundation
import Synchronization
import Testing

@testable import MemKit

/// Plays one scripted connection per `run`: announces its sequence numbers, then ends.
final class FakeConnector: ChangeStreamConnector {
    struct Connection: Sendable {
        var announce: [String] = []
        var end: StreamEnd
    }

    private let script: Mutex<[Connection]>
    private let tokens = Mutex<[String]>([])

    init(_ script: [Connection]) {
        self.script = Mutex(script)
    }

    var tokensUsed: [String] { tokens.withLock { $0 } }

    func run(accessToken: String, onChanged: @escaping @Sendable (String) async -> Void) async
        -> StreamEnd
    {
        tokens.withLock { $0.append(accessToken) }
        guard let connection = script.withLock({ $0.isEmpty ? nil : $0.removeFirst() }) else {
            // Out of script: hold the connection until the test cancels.
            try? await Task.sleep(for: .seconds(3600))
            return .dropped(connected: true)
        }
        for seq in connection.announce {
            await onChanged(seq)
        }
        return connection.end
    }
}

/// Records each sleep, and cancels after a set number so a loop under test stops.
final class FakeSleeper: Sendable {
    private let slept = Mutex<[Duration]>([])
    private let limit: Int

    init(limit: Int = 100) {
        self.limit = limit
    }

    var durations: [Duration] { slept.withLock { $0 } }

    var sleep: LiveUpdates.Sleep {
        { duration in
            let count = self.slept.withLock {
                $0.append(duration)
                return $0.count
            }
            if count >= self.limit {
                throw CancellationError()
            }
        }
    }
}

final class Counter: Sendable {
    private let value = Mutex(0)
    var count: Int { value.withLock { $0 } }
    func increment() { value.withLock { $0 += 1 } }
}

@Suite("LiveUpdates")
struct LiveUpdatesTests {
    let start = Date(timeIntervalSince1970: 1_798_675_200)
    let syncs = Counter()

    func live(
        _ connector: FakeConnector,
        sleeper: FakeSleeper,
        tokens: MemoryTokenStore? = nil,
        tokenServer: FakeTokenServer = FakeTokenServer([]),
        cursor: String = "0"
    ) throws -> LiveUpdates {
        let store = try MemStore.inMemory(clock: HybridClock(nodeId: "phone"))
        try store.apply(serverRows: [], cursor: cursor)
        let session = AuthSession(
            client: OAuthClient(server: URL(string: "https://mem.test/")!, send: tokenServer.send),
            store: tokens
                ?? MemoryTokenStore(
                    Tokens(accessToken: "a1", refreshToken: "r1", expiresAt: .distantFuture)),
            now: { start })
        let syncs = syncs
        return LiveUpdates(
            connector: connector, session: session, store: store,
            sync: { syncs.increment() }, sleep: sleeper.sleep, jitter: { 1 })
    }

    @Test("syncs when the server announces a sequence number past the local cursor")
    func announces() async throws {
        let connector = FakeConnector([
            .init(announce: ["41", "42", "100"], end: .revoked)
        ])

        try await live(connector, sleeper: FakeSleeper(), cursor: "42").stream()

        // 41 and 42 are already here; 100 is ahead, though it sorts before 42 as text.
        #expect(syncs.count == 1)
    }

    @Test("stops for good when the grant is revoked")
    func revoked() async throws {
        let connector = FakeConnector([.init(end: .revoked)])

        let end = try await live(connector, sleeper: FakeSleeper()).stream()

        #expect(end == .revoked)
        #expect(connector.tokensUsed == ["a1"])
    }

    @Test("stops when there are no tokens to connect with")
    func signedOut() async throws {
        let connector = FakeConnector([])

        let end = try await live(connector, sleeper: FakeSleeper(), tokens: MemoryTokenStore())
            .stream()

        #expect(end == .revoked)
        #expect(connector.tokensUsed.isEmpty)
    }

    @Test("refreshes and reconnects straight away when a connected socket's token expires")
    func expired() async throws {
        let connector = FakeConnector([
            .init(end: .expired(connected: true)), .init(end: .revoked),
        ])
        let sleeper = FakeSleeper()

        try await live(
            connector, sleeper: sleeper,
            tokenServer: FakeTokenServer([.tokens(access: "a2", refresh: "r2")])
        ).stream()

        #expect(connector.tokensUsed == ["a1", "a2"])
        #expect(sleeper.durations.isEmpty)
    }

    @Test("backs off when a fresh token is refused at once, rather than spinning")
    func refusedAtOnce() async throws {
        let connector = FakeConnector([
            .init(end: .expired(connected: false)), .init(end: .expired(connected: false)),
            .init(end: .revoked),
        ])
        let sleeper = FakeSleeper()

        try await live(
            connector, sleeper: sleeper,
            tokenServer: FakeTokenServer([
                .tokens(access: "a2", refresh: "r2"), .tokens(access: "a3", refresh: "r3"),
            ])
        ).stream()

        #expect(sleeper.durations == [.seconds(1), .seconds(2)])
    }

    @Test("syncs and backs off exponentially while the connection keeps dropping")
    func dropped() async throws {
        let connector = FakeConnector(
            Array(repeating: .init(end: .dropped(connected: false)), count: 9))
        let sleeper = FakeSleeper(limit: 9)

        try await live(connector, sleeper: sleeper).stream()

        #expect(
            sleeper.durations == [1, 2, 4, 8, 16, 32, 60, 60, 60].map { Duration.seconds($0) })
        #expect(syncs.count == 9)
    }

    @Test("starts the backoff over after a connection that worked")
    func recovered() async throws {
        let connector = FakeConnector([
            .init(end: .dropped(connected: false)), .init(end: .dropped(connected: false)),
            .init(end: .dropped(connected: true)), .init(end: .revoked),
        ])
        let sleeper = FakeSleeper()

        try await live(connector, sleeper: sleeper).stream()

        #expect(sleeper.durations == [.seconds(1), .seconds(2), .seconds(1)])
    }

    @Test("polls once a minute until cancelled")
    func polls() async throws {
        let sleeper = FakeSleeper(limit: 3)

        try await live(FakeConnector([]), sleeper: sleeper).poll()

        #expect(syncs.count == 3)
        #expect(sleeper.durations == Array(repeating: .seconds(60), count: 3))
    }

    @Test("scales the backoff by the jitter")
    func jitter() {
        #expect(LiveUpdates.backoff(failures: 3, jitter: 0.5) == .seconds(2))
    }
}
