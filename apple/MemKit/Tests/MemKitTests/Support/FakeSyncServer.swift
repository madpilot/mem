import Foundation
import Synchronization

@testable import MemKit

/// An in-memory server with the merge rules of the real one: per-field last-writer-wins, delete
/// wins, and one `seq` across every row.
final class FakeSyncServer: SyncTransport {
    private struct State {
        var rows: [String: SyncedRow] = [:]
        var seq = 0
        var purgedSeq = 0
        var online = true
        var rejectedIds: Set<String> = []
        var pushes: [[PendingOperation]] = []
    }

    private let state = Mutex(State())

    var rows: [SyncedRow] {
        state.withLock { $0.rows.values.sorted { $0.id < $1.id } }
    }

    var pushes: [[PendingOperation]] {
        state.withLock { $0.pushes }
    }

    func setOnline(_ online: Bool) {
        state.withLock { $0.online = online }
    }

    /// Makes the server refuse any operation on this row, as it would a malformed one.
    func reject(rowId: String) {
        state.withLock { _ = $0.rejectedIds.insert(rowId) }
    }

    /// Deletes every tombstone, as the hourly purge does after 30 days.
    func purgeTombstones() {
        state.withLock { state in
            for (key, row) in state.rows where row.isDeleted {
                state.purgedSeq = max(state.purgedSeq, Int(row.seq ?? "0") ?? 0)
                state.rows[key] = nil
            }
        }
    }

    func push(_ operations: [PendingOperation]) async throws(SyncError) -> [SyncedRow] {
        try state.withLock { (state) throws(SyncError) -> [SyncedRow] in
            guard state.online else { throw .unavailable("offline") }
            state.pushes.append(operations)
            if let bad = operations.first(where: { state.rejectedIds.contains($0.rowId) }) {
                throw .rejected("\(bad.rowId) is refused.")
            }
            var touched: [String: SyncedRow] = [:]
            for operation in operations {
                let key = "\(operation.entity.rawValue):\(operation.rowId)"
                var row =
                    state.rows[key]
                    ?? SyncedRow(
                        entity: operation.entity, id: operation.rowId, fields: [:],
                        fieldClocks: [:], seq: nil)
                if row.isDeleted && row.seq != nil {
                    touched[key] = row
                    continue
                }
                var changed = row.seq == nil
                for (field, value) in operation.fields {
                    let stamp = operation.clocks[field] ?? ""
                    if let stored = row.fieldClocks[field], stored >= stamp {
                        continue
                    }
                    row.fields[field] = value
                    row.fieldClocks[field] = stamp
                    changed = true
                }
                if changed {
                    state.seq += 1
                    row.seq = String(state.seq)
                    state.rows[key] = row
                }
                touched[key] = row
            }
            return touched.values.sorted { Int($0.seq ?? "0") ?? 0 < Int($1.seq ?? "0") ?? 0 }
        }
    }

    func pull(since cursor: String, limit: Int) async throws(SyncError) -> ChangePage {
        try state.withLock { (state) throws(SyncError) -> ChangePage in
            guard state.online else { throw .unavailable("offline") }
            let since = Int(cursor) ?? 0
            if since > 0 && since < state.purgedSeq {
                throw .gone
            }
            let newer = state.rows.values
                .filter { Int($0.seq ?? "0") ?? 0 > since }
                .sorted { Int($0.seq ?? "0") ?? 0 < Int($1.seq ?? "0") ?? 0 }
            let page = Array(newer.prefix(limit))
            return ChangePage(
                rows: page,
                cursor: page.last?.seq ?? cursor,
                hasMore: newer.count > limit
            )
        }
    }
}

/// A device: its own clock and store, syncing with the fake server.
struct FakeDevice {
    let store: MemStore
    let engine: SyncEngine

    init(store: MemStore, engine: SyncEngine) {
        self.store = store
        self.engine = engine
    }

    init(node: String, server: FakeSyncServer, clock: FakeClock, batchSize: Int = 100) throws {
        store = try MemStore.inMemory(clock: HybridClock(nodeId: node, now: clock.now))
        engine = SyncEngine(store: store, transport: server, batchSize: batchSize)
    }

    /// Every live row's fields, keyed by entity and ID, for comparing devices.
    func snapshot() throws -> [String: [String: JSONValue]] {
        var snapshot: [String: [String: JSONValue]] = [:]
        for entity in Entity.allCases {
            for row in try store.rows(entity) {
                snapshot["\(entity.rawValue):\(row.id)"] = row.fields
            }
        }
        return snapshot
    }
}
