import Foundation

/// What one sync did.
public struct SyncReport: Equatable, Sendable {
    public var pushed = 0
    /// Writes the server refused on their own, and that were dropped so the rest could go.
    public var dropped: [PendingOperation] = []
    public var pulled = 0
    /// The store was wiped and refilled after `410 Gone`.
    public var resynced = false
}

/// Pushes queued writes, then pulls what changed. An actor, so one sync runs at a time per
/// process; other processes share the store through SQLite.
public actor SyncEngine {
    private let store: MemStore
    private let transport: any SyncTransport
    private let batchSize: Int

    public init(store: MemStore, transport: any SyncTransport, batchSize: Int = 100) {
        self.store = store
        self.transport = transport
        self.batchSize = batchSize
    }

    public func sync() async throws -> SyncReport {
        var report = SyncReport()
        try await push(into: &report)
        do {
            try await pull(into: &report)
        } catch .gone {
            // Rows deleted while this device was away have been purged, so its copy may hold rows
            // that no longer exist. Its queued writes may name them too, and are dropped with it.
            try store.reset()
            report.resynced = true
            try await pull(into: &report)
        }
        return report
    }

    private func push(into report: inout SyncReport) async throws {
        while true {
            let batch = try store.pendingOperations(limit: batchSize)
            if batch.isEmpty {
                return
            }
            do {
                try store.apply(serverRows: try await transport.push(batch))
                try store.removeOperations(batch.map(\.outboxId))
                report.pushed += batch.count
            } catch SyncError.rejected {
                // One bad write fails the whole batch. Sending each alone finds it, so a write
                // the server will never accept can't stop every later one from syncing.
                try await pushOneByOne(batch, into: &report)
            }
        }
    }

    private func pushOneByOne(_ batch: [PendingOperation], into report: inout SyncReport)
        async throws
    {
        for operation in batch {
            do {
                try store.apply(serverRows: try await transport.push([operation]))
                report.pushed += 1
            } catch SyncError.rejected {
                report.dropped.append(operation)
            }
            try store.removeOperations([operation.outboxId])
        }
    }

    private func pull(into report: inout SyncReport) async throws(SyncError) {
        do {
            var hasMore = true
            while hasMore {
                let page = try await transport.pull(since: try store.cursor(), limit: batchSize)
                try store.apply(serverRows: page.rows, cursor: page.cursor)
                report.pulled += page.rows.count
                hasMore = page.hasMore
            }
        } catch let error as SyncError {
            throw error
        } catch {
            throw .unavailable(String(describing: error))
        }
    }
}
