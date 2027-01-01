import Foundation

extension JSONValue {
    /// Decodes a nested value, such as a `TaskDate`, by round-tripping it through JSON.
    func decoded<VALUE: Decodable>(as type: VALUE.Type) -> VALUE? {
        guard !isNull, let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    init<VALUE: Encodable>(encoding value: VALUE) throws {
        self = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(value))
    }
}

/// A category, read from its synced row.
public struct CategoryItem: Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var parentId: String?
    public var position: String
    public var isInbox: Bool
    /// Archived itself. A category beneath an archived one is hidden too, but keeps its own value,
    /// so unarchiving the parent brings back the same tree.
    public var isArchived: Bool

    public init?(row: SyncedRow) {
        guard row.entity == .category, !row.isDeleted, let name = row.fields["name"]?.stringValue
        else {
            return nil
        }
        id = row.id
        self.name = name
        parentId = row.fields["parentId"]?.stringValue
        // A category created on this device has no position until the server picks one.
        position = row.fields["position"]?.stringValue ?? "~"
        isInbox = row.fields["isInbox"]?.boolValue ?? false
        isArchived = !(row.fields["archivedAt"]?.isNull ?? true)
    }
}

/// A task, read from its synced row.
public struct TaskItem: Identifiable, Equatable, Sendable {
    public var id: String
    public var title: String
    public var notes: String?
    public var categoryId: String?
    /// The task this is a sub-task of. Sub-tasks nest one level only, and share their parent's
    /// category.
    public var parentTaskId: String?
    public var priority: Int
    /// `nil` until the server places a task created on this device. It sorts last until then.
    public var position: String?
    public var doDate: TaskDate?
    public var deadline: TaskDate?
    public var completedAt: String?

    public init?(row: SyncedRow) {
        guard row.entity == .task, !row.isDeleted else { return nil }
        id = row.id
        title = row.fields["title"]?.stringValue ?? row.fields["rawInput"]?.stringValue ?? ""
        notes = row.fields["notes"]?.stringValue
        categoryId = row.fields["categoryId"]?.stringValue
        parentTaskId = row.fields["parentTaskId"]?.stringValue
        priority = row.fields["priority"]?.intValue ?? 3
        position = row.fields["position"]?.stringValue
        doDate = row.fields["doDate"]?.decoded(as: TaskDate.self)
        deadline = row.fields["deadline"]?.decoded(as: TaskDate.self)
        completedAt = row.fields["completedAt"]?.stringValue
    }

    public var isCompleted: Bool { completedAt != nil }
    public var isSubTask: Bool { parentTaskId != nil }
}

/// A task on the Today list.
public struct TodayEntry: Identifiable, Equatable, Sendable {
    public var task: TaskItem
    /// Its do date or deadline is before today.
    public var overdue: Bool
    /// Its deadline is today or earlier. These lead Today, ahead of tasks that are only late
    /// against their do date, because a deadline can't be moved.
    public var deadlineDue: Bool

    public var id: String { task.id }
}

/// A category in the outline, with how far it's indented.
public struct OutlineRow: Identifiable, Equatable, Sendable {
    public var category: CategoryItem
    public var depth: Int

    public var id: String { category.id }
}
