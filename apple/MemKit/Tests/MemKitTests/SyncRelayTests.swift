import Foundation
import Synchronization
import Testing

@testable import MemKit

/// Counts the calls that reach it, and answers each with one error.
final class FailingTransport: SyncTransport {
    private let calls = Mutex(0)
    private let error: SyncError

    init(_ error: SyncError) {
        self.error = error
    }

    var callCount: Int { calls.withLock { $0 } }

    func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow] {
        calls.withLock { $0 += 1 }
        throw error
    }

    func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage {
        calls.withLock { $0 += 1 }
        throw error
    }
}

@Suite("Syncing through the phone")
struct SyncRelayTests {
    let clock = FakeClock()
    let server = FakeSyncServer()

    func relay(to transport: (any SyncTransport)?) -> RelayedSyncTransport {
        let phone = SyncRelay(transport: transport)
        return RelayedSyncTransport { await phone.answer($0) }
    }

    @Suite("when the Watch has no network") struct Offline {
        let clock = FakeClock()
        let server = FakeSyncServer()
        let noNetwork = FailingTransport(.unavailable("offline"))

        func watch(fallback: (any SyncTransport)?) throws -> FakeDevice {
            let store = try MemStore.inMemory(clock: HybridClock(nodeId: "watch", now: clock.now))
            let transport = FallbackSyncTransport(primary: noNetwork) { fallback }
            return FakeDevice(store: store, engine: SyncEngine(store: store, transport: transport))
        }

        @Test("pushes and pulls through the phone")
        func relays() async throws {
            let phone = try FakeDevice(node: "phone", server: server, clock: clock)
            try phone.store.write(.task, id: "t1", fields: ["title": .string("From the phone")])
            _ = try await phone.engine.sync()
            let watch = try watch(fallback: SyncRelayTests().relay(to: server))
            try watch.store.write(.task, id: "t2", fields: ["title": .string("From the Watch")])

            let report = try await watch.engine.sync()

            #expect(report.pushed == 1)
            #expect(
                try watch.store.row(.task, id: "t1")?.fields["title"] == .string("From the phone"))
            #expect(server.rows.map(\.id) == ["t1", "t2"])
        }

        @Test("stays unavailable while the phone is out of reach")
        func unreachable() async throws {
            let watch = try watch(fallback: nil)
            try watch.store.write(.task, id: "t1", fields: ["title": .string("Later")])

            await #expect(throws: SyncError.unavailable("offline")) {
                try await watch.engine.sync()
            }
            #expect(try watch.store.pendingOperations().count == 1)
        }
    }

    @Test("doesn't relay an error the server gave")
    func serverAnswered() async throws {
        let relayed = FailingTransport(.unavailable("unused"))
        let transport = FallbackSyncTransport(primary: FailingTransport(.unauthorized)) {
            relayed
        }

        await #expect(throws: SyncError.unauthorized) {
            try await transport.pull(since: "0", limit: 10)
        }
        #expect(relayed.callCount == 0)
    }

    @Test("passes on the server's refusal of a relayed push")
    func refusal() async throws {
        server.reject(rowId: "t1")
        let operation = PendingOperation(
            outboxId: 1, entity: .task, rowId: "t1", fields: ["title": .string("Bad")],
            clocks: ["title": "0"])

        await #expect(throws: SyncError.rejected("t1 is refused.")) {
            try await relay(to: server).push([operation])
        }
    }

    @Test("reports a signed-out phone as unavailable")
    func signedOut() async throws {
        await #expect(throws: SyncError.unavailable("The phone isn't signed in.")) {
            try await relay(to: nil).pull(since: "0", limit: 10)
        }
    }

    @Test("reports a phone that doesn't answer as unavailable")
    func noAnswer() async throws {
        struct NotReachable: Error {}
        let transport = RelayedSyncTransport { _ in throw NotReachable() }

        await #expect {
            try await transport.pull(since: "0", limit: 10)
        } throws: {
            guard case .unavailable = $0 as? SyncError else { return false }
            return true
        }
    }
}
