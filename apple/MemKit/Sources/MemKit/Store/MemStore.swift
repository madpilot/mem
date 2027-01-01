import Foundation
import GRDB

/// The device's copy of every synced row, plus the writes waiting to be pushed. The app, its
/// extensions and the Watch each open one, on a file in their shared container.
public final class MemStore: Sendable {
    private let db: any DatabaseWriter
    private let clock: HybridClock

    /// Opens or creates the store at `url`. WAL mode lets the widget read while the app writes.
    public convenience init(url: URL, clock: HybridClock) throws {
        var configuration = Configuration()
        configuration.busyMode = .timeout(5)
        // iOS kills a suspended app that holds a lock on a file in a shared container. With this
        // on, MemStore.suspend() makes GRDB release its locks before the app is suspended.
        configuration.observesSuspensionNotifications = true
        try self.init(
            writer: DatabasePool(path: url.path, configuration: configuration), clock: clock)
    }

    /// Releases database locks before the app is suspended, and refuses new work until resumed.
    public static func suspend() {
        NotificationCenter.default.post(name: Database.suspendNotification, object: nil)
    }

    public static func resume() {
        NotificationCenter.default.post(name: Database.resumeNotification, object: nil)
    }

    /// An in-memory store, for tests and previews.
    public static func inMemory(clock: HybridClock) throws -> MemStore {
        try MemStore(writer: DatabaseQueue(), clock: clock)
    }

    init(writer: any DatabaseWriter, clock: HybridClock) throws {
        db = writer
        self.clock = clock
        try Self.migrator.migrate(db)
    }

    private static var migrator: DatabaseMigrator {
        var migrator = DatabaseMigrator()
        migrator.registerMigration("1-rows-outbox-state") { db in
            try db.create(table: "row") { table in
                table.column("entity", .text).notNull()
                table.column("id", .text).notNull()
                table.column("fields", .text).notNull()
                table.column("fieldClocks", .text).notNull()
                table.column("seq", .text)
                table.primaryKey(["entity", "id"])
            }
            try db.create(table: "outbox") { table in
                table.autoIncrementedPrimaryKey("id")
                table.column("entity", .text).notNull()
                table.column("rowId", .text).notNull()
                table.column("fields", .text).notNull()
                table.column("clocks", .text).notNull()
            }
            try db.create(table: "state") { table in
                table.primaryKey("key", .text)
                table.column("value", .text).notNull()
            }
        }
        return migrator
    }

    // MARK: Reading

    public func row(_ entity: Entity, id: String) throws -> SyncedRow? {
        try db.read { db in try Self.fetchRow(db, entity, id) }
    }

    /// Every row of a kind, deleted ones included.
    public func rows(_ entity: Entity) throws -> [SyncedRow] {
        try db.read { db in
            try Row.fetchAll(
                db, sql: "SELECT * FROM row WHERE entity = ?", arguments: [entity.rawValue]
            )
            .map(Self.decode)
        }
    }

    /// The change feed cursor this store has caught up to.
    public func cursor() throws -> String {
        try db.read { db in try Self.state(db, "cursor") ?? "0" }
    }

    public func pendingOperations(limit: Int = 100) throws -> [PendingOperation] {
        try db.read { db in
            try Row.fetchAll(
                db, sql: "SELECT * FROM outbox ORDER BY id LIMIT ?", arguments: [limit]
            )
            .map { row in
                PendingOperation(
                    outboxId: row["id"],
                    entity: Entity(rawValue: row["entity"]) ?? .task,
                    rowId: row["rowId"],
                    fields: try Self.decodeJSON(row["fields"]),
                    clocks: try Self.decodeJSON(row["clocks"])
                )
            }
        }
    }

    // MARK: Writing

    /// Writes fields to a row, creating it if it's new, and queues the write for the server. Every
    /// field gets one new stamp, later than any the row already has.
    @discardableResult
    public func write(_ entity: Entity, id: String, fields: [String: JSONValue]) throws -> SyncedRow
    {
        try db.write { db in
            var row =
                try Self.fetchRow(db, entity, id)
                ?? SyncedRow(entity: entity, id: id, fields: [:], fieldClocks: [:], seq: nil)
            let stamp = clock.tick(observing: row.fieldClocks.values)
            var clocks: [String: String] = [:]
            for (field, value) in fields {
                row.fields[field] = value
                row.fieldClocks[field] = stamp
                clocks[field] = stamp
            }
            try Self.save(db, row)
            try db.execute(
                sql: "INSERT INTO outbox (entity, rowId, fields, clocks) VALUES (?, ?, ?, ?)",
                arguments: [
                    entity.rawValue, id, try Self.encodeJSON(fields), try Self.encodeJSON(clocks),
                ]
            )
            return row
        }
    }

    /// Merges rows from the server, and moves the cursor if one is given, in one transaction.
    public func apply(serverRows: [SyncedRow], cursor: String? = nil) throws {
        try db.write { db in
            for server in serverRows {
                let local = try Self.fetchRow(db, server.entity, server.id)
                try Self.save(db, local?.merged(withServer: server) ?? server)
            }
            if let cursor {
                try Self.setState(db, "cursor", cursor)
            }
        }
    }

    /// Removes pushed operations from the outbox.
    public func removeOperations(_ outboxIds: [Int64]) throws {
        _ = try db.write { db in
            try db.execute(
                sql:
                    "DELETE FROM outbox WHERE id IN (\(outboxIds.map { _ in "?" }.joined(separator: ",")))",
                arguments: StatementArguments(outboxIds)
            )
        }
    }

    /// Forgets everything, as after `410 Gone`: rows, queued writes and the cursor.
    public func reset() throws {
        try db.write { db in
            try db.execute(
                sql: "DELETE FROM row; DELETE FROM outbox; DELETE FROM state WHERE key = 'cursor'")
        }
    }

    // MARK: Encoding

    private static func fetchRow(_ db: Database, _ entity: Entity, _ id: String) throws
        -> SyncedRow?
    {
        try Row.fetchOne(
            db,
            sql: "SELECT * FROM row WHERE entity = ? AND id = ?",
            arguments: [entity.rawValue, id]
        ).map(decode)
    }

    private static func save(_ db: Database, _ row: SyncedRow) throws {
        try db.execute(
            sql: """
                INSERT INTO row (entity, id, fields, fieldClocks, seq) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (entity, id) DO UPDATE SET
                  fields = excluded.fields, fieldClocks = excluded.fieldClocks, seq = excluded.seq
                """,
            arguments: [
                row.entity.rawValue, row.id, try encodeJSON(row.fields),
                try encodeJSON(row.fieldClocks), row.seq,
            ]
        )
    }

    private static func decode(_ row: Row) throws -> SyncedRow {
        SyncedRow(
            entity: Entity(rawValue: row["entity"]) ?? .task,
            id: row["id"],
            fields: try decodeJSON(row["fields"]),
            fieldClocks: try decodeJSON(row["fieldClocks"]),
            seq: row["seq"]
        )
    }

    private static func state(_ db: Database, _ key: String) throws -> String? {
        try String.fetchOne(db, sql: "SELECT value FROM state WHERE key = ?", arguments: [key])
    }

    private static func setState(_ db: Database, _ key: String, _ value: String) throws {
        try db.execute(
            sql:
                "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            arguments: [key, value]
        )
    }

    private static func encodeJSON(_ value: some Encodable) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }

    private static func decodeJSON<VALUE: Decodable>(_ text: String) throws -> VALUE {
        try JSONDecoder().decode(VALUE.self, from: Data(text.utf8))
    }
}
