import Foundation
import Testing

@testable import MemKit

@Suite("SyncEngine")
struct SyncEngineTests {
    let clock = FakeClock()
    let server = FakeSyncServer()

    func device(_ node: String, batchSize: Int = 100) throws -> FakeDevice {
        try FakeDevice(node: node, server: server, clock: clock, batchSize: batchSize)
    }

    @Suite("a local write") struct LocalWrite {
        let clock = FakeClock()
        let server = FakeSyncServer()

        @Test("is queued and reaches the server on the next sync")
        func pushes() async throws {
            let phone = try FakeDevice(node: "phone", server: server, clock: clock)
            try phone.store.write(.task, id: "t1", fields: ["title": .string("Buy milk")])

            #expect(try phone.store.pendingOperations().count == 1)
            let report = try await phone.engine.sync()

            #expect(report.pushed == 1)
            #expect(try phone.store.pendingOperations().isEmpty)
            #expect(server.rows.first?.fields["title"] == .string("Buy milk"))
        }

        @Test("survives a pull that brings an older value")
        func keepsNewerLocal() async throws {
            let phone = try FakeDevice(node: "phone", server: server, clock: clock)
            let watch = try FakeDevice(node: "watch", server: server, clock: clock)
            try watch.store.write(.task, id: "t1", fields: ["title": .string("From the watch")])
            _ = try await watch.engine.sync()
            clock.advance(by: 1)
            try phone.store.write(.task, id: "t1", fields: ["title": .string("From the phone")])

            try phone.store.apply(serverRows: server.rows)

            #expect(
                try phone.store.row(.task, id: "t1")?.fields["title"] == .string("From the phone"))
        }
    }

    @Test("pages through the change feed")
    func pages() async throws {
        let phone = try device("phone", batchSize: 2)
        let watch = try device("watch", batchSize: 2)
        for index in 1...5 {
            try watch.store.write(
                .task, id: "t\(index)", fields: ["title": .string("Task \(index)")])
        }
        _ = try await watch.engine.sync()

        let report = try await phone.engine.sync()

        #expect(report.pulled == 5)
        #expect(try phone.store.rows(.task).count == 5)
        #expect(try phone.store.cursor() == "5")
    }

    @Test("drops a write the server refuses, and sends the rest")
    func dropsRejected() async throws {
        let phone = try device("phone")
        try phone.store.write(.task, id: "good1", fields: ["title": .string("One")])
        try phone.store.write(.task, id: "bad", fields: ["title": .string("Refused")])
        try phone.store.write(.task, id: "good2", fields: ["title": .string("Two")])
        server.reject(rowId: "bad")

        let report = try await phone.engine.sync()

        #expect(report.dropped.map(\.rowId) == ["bad"])
        #expect(report.pushed == 2)
        #expect(server.rows.map(\.id) == ["good1", "good2"])
        #expect(try phone.store.pendingOperations().isEmpty)
    }

    @Test("keeps queued writes while offline")
    func offline() async throws {
        let phone = try device("phone")
        try phone.store.write(.task, id: "t1", fields: ["title": .string("Buy milk")])
        server.setOnline(false)

        await #expect(throws: SyncError.unavailable("offline")) { try await phone.engine.sync() }

        #expect(try phone.store.pendingOperations().count == 1)
    }

    @Test("starts over after 410 Gone")
    func resyncs() async throws {
        let phone = try device("phone")
        let watch = try device("watch")
        try watch.store.write(.task, id: "kept", fields: ["title": .string("Kept")])
        try watch.store.write(.task, id: "gone", fields: ["title": .string("Gone")])
        _ = try await watch.engine.sync()
        _ = try await phone.engine.sync()
        try watch.store.write(
            .task, id: "gone", fields: ["deletedAt": .string("2026-12-31T00:00:00Z")])
        try watch.store.write(.task, id: "later", fields: ["title": .string("Later")])
        _ = try await watch.engine.sync()
        server.purgeTombstones()

        let report = try await phone.engine.sync()

        #expect(report.resynced)
        #expect(try phone.store.rows(.task).map(\.id).sorted() == ["kept", "later"])
    }

    @Test("delete wins over a later edit from another device")
    func deleteWins() async throws {
        let phone = try device("phone")
        let watch = try device("watch")
        try phone.store.write(.task, id: "t1", fields: ["title": .string("Pack")])
        _ = try await phone.engine.sync()
        _ = try await watch.engine.sync()
        try phone.store.write(
            .task, id: "t1", fields: ["deletedAt": .string("2026-12-31T00:00:00Z")])
        clock.advance(by: 1)
        try watch.store.write(.task, id: "t1", fields: ["title": .string("Pack the car")])

        _ = try await phone.engine.sync()
        _ = try await watch.engine.sync()

        #expect(try watch.store.row(.task, id: "t1")?.isDeleted == true)
    }
}

/// A seeded random number generator, so a failing convergence run can be replayed.
struct SplitMix64: RandomNumberGenerator {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var value = state
        value = (value ^ (value >> 30)) &* 0xBF58_476D_1CE4_E5B9
        value = (value ^ (value >> 27)) &* 0x94D0_49BB_1331_11EB
        return value ^ (value >> 31)
    }
}

@Suite("Convergence")
struct ConvergenceTests {
    @Test("every device ends with the server's rows, whatever the order", arguments: 1...20)
    func converges(seed: UInt64) async throws {
        var random = SplitMix64(state: seed)
        let clock = FakeClock()
        let server = FakeSyncServer()
        let devices = try ["phone", "watch", "cli0"].map {
            try FakeDevice(node: $0, server: server, clock: clock)
        }
        let ids = (1...4).map { "t\($0)" }
        let fields = ["title", "priority", "notes", "completedAt"]

        for _ in 0..<60 {
            let device = devices.randomElement(using: &random)!
            let id = ids.randomElement(using: &random)!
            switch Int.random(in: 0..<10, using: &random) {
            case 0:
                try device.store.write(
                    .task, id: id, fields: ["deletedAt": .string("2026-12-31T00:00:00Z")])
            case 1...3:
                _ = try? await device.engine.sync()
            default:
                let field = fields.randomElement(using: &random)!
                let value = JSONValue.number(Double(Int.random(in: 0..<100, using: &random)))
                try device.store.write(.task, id: id, fields: [field: value])
            }
            // Clocks drift apart and move at different speeds.
            clock.advance(by: Double(Int.random(in: -2...5, using: &random)) / 1000)
        }
        for _ in 0..<2 {
            for device in devices {
                _ = try await device.engine.sync()
            }
        }

        let expected = Dictionary(
            uniqueKeysWithValues: server.rows.map { ("task:\($0.id)", $0.fields) })
        for device in devices {
            #expect(try device.snapshot() == expected)
        }
    }
}
