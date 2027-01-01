import Foundation

/// The kinds of row the change feed carries, named as the API names them.
public enum Entity: String, Codable, CaseIterable, Sendable {
    case category, task, alarm, place, focusProfile
}

/// One synced row: its fields, the stamp of the last write to each, and the `seq` the server
/// gave it. `deletedAt` is a field like any other, so deleting is a field write.
public struct SyncedRow: Codable, Equatable, Sendable {
    public var entity: Entity
    public var id: String
    public var fields: [String: JSONValue]
    public var fieldClocks: [String: String]
    /// `nil` until the server has the row.
    public var seq: String?

    public init(
        entity: Entity,
        id: String,
        fields: [String: JSONValue],
        fieldClocks: [String: String],
        seq: String?
    ) {
        self.entity = entity
        self.id = id
        self.fields = fields
        self.fieldClocks = fieldClocks
        self.seq = seq
    }

    public var isDeleted: Bool {
        guard let deletedAt = fields["deletedAt"] else { return false }
        return !deletedAt.isNull
    }

    /// Combines the server's copy of a row with this device's copy. Each field keeps whichever
    /// value has the later stamp, so a local write the server hasn't seen yet survives a pull,
    /// and a server override, which always carries a newer stamp, replaces the local value. Once
    /// either copy is deleted, the row stays deleted.
    public func merged(withServer server: SyncedRow) -> SyncedRow {
        if server.isDeleted {
            return server
        }
        var result = server
        for (field, localStamp) in fieldClocks {
            if let serverStamp = server.fieldClocks[field], serverStamp >= localStamp {
                continue
            }
            result.fields[field] = fields[field] ?? .null
            result.fieldClocks[field] = localStamp
        }
        if isDeleted && !server.isDeleted {
            result.fields["deletedAt"] = fields["deletedAt"]
            result.fieldClocks["deletedAt"] = fieldClocks["deletedAt"]
        }
        return result
    }
}

/// A local write waiting to be pushed.
public struct PendingOperation: Codable, Equatable, Sendable {
    /// Its place in the outbox. Operations are pushed in this order.
    public var outboxId: Int64
    public var entity: Entity
    public var rowId: String
    public var fields: [String: JSONValue]
    public var clocks: [String: String]
}

/// A page of the change feed.
public struct ChangePage: Codable, Equatable, Sendable {
    public var rows: [SyncedRow]
    public var cursor: String
    public var hasMore: Bool

    public init(rows: [SyncedRow], cursor: String, hasMore: Bool) {
        self.rows = rows
        self.cursor = cursor
        self.hasMore = hasMore
    }
}
