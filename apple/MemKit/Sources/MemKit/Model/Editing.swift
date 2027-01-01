import Foundation

/// One change to a task from the detail sheet.
public enum TaskEdit: Equatable, Sendable {
    case title(String)
    /// `nil` or empty clears the notes.
    case notes(String?)
    case category(String)
    case priority(Int)
    case doDate(TaskDate?)
    case deadline(TaskDate?)
}

extension MemStore {
    public func task(id: String) throws -> TaskItem? {
        try row(.task, id: id).flatMap(TaskItem.init(row:))
    }

    public func edit(taskId: String, _ edit: TaskEdit) throws {
        let field: String
        let value: JSONValue
        switch edit {
        case .title(let title):
            field = "title"
            value = .string(title)
        case .notes(let notes):
            field = "notes"
            // The server stores no notes as null, not as an empty string.
            value = notes.flatMap { $0.isEmpty ? nil : JSONValue.string($0) } ?? .null
        case .category(let categoryId):
            field = "categoryId"
            value = .string(categoryId)
        case .priority(let priority):
            field = "priority"
            value = .number(Double(priority))
        case .doDate(let date):
            field = "doDate"
            value = try date.map(JSONValue.init(encoding:)) ?? .null
        case .deadline(let date):
            field = "deadline"
            value = try date.map(JSONValue.init(encoding:)) ?? .null
        }
        try write(.task, id: taskId, fields: [field: value])
    }

    /// Copies an open task with its fields and alarms. Returns the copy's ID. The server places the
    /// copy at the end of its priority, and a completed task's copy starts open.
    @discardableResult
    public func duplicateTask(id: String, as newId: String = UUID().uuidString.lowercased())
        throws -> String?
    {
        guard let task = try task(id: id) else { return nil }
        var fields: [String: JSONValue] = [
            "title": .string(task.title),
            "priority": .number(Double(task.priority)),
            "doDate": try task.doDate.map(JSONValue.init(encoding:)) ?? .null,
            "deadline": try task.deadline.map(JSONValue.init(encoding:)) ?? .null,
        ]
        if let categoryId = task.categoryId {
            fields["categoryId"] = .string(categoryId)
        }
        if let notes = task.notes, !notes.isEmpty {
            fields["notes"] = .string(notes)
        }
        try write(.task, id: newId, fields: fields)
        for alarm in try alarms(forTask: id) {
            try addAlarm(taskId: newId, trigger: alarm.trigger, isPriority: alarm.isPriority)
        }
        return newId
    }

    /// A task's alarms, in no particular order.
    public func alarms(forTask taskId: String) throws -> [AlarmItem] {
        try alarms().filter { $0.taskId == taskId }
    }

    /// Adds an alarm to a task. Returns its ID. An alarm's trigger can't change once synced, so
    /// changing one means deleting it and adding another.
    @discardableResult
    public func addAlarm(
        taskId: String, trigger: AlarmItem.Trigger, isPriority: Bool = false,
        id: String = UUID().uuidString.lowercased()
    ) throws -> String {
        // Only the trigger's own fields: the server refuses a row that mixes kinds.
        var fields: [String: JSONValue] = [
            "taskId": .string(taskId), "isPriority": .bool(isPriority),
        ]
        switch trigger {
        case .at(let at):
            fields["kind"] = .string("absolute")
            fields["at"] = try JSONValue(encoding: at)
        case .relative(let anchor, let offsetMinutes):
            fields["kind"] = .string("relative")
            fields["anchor"] = .string(anchor.rawValue)
            fields["offsetMinutes"] = .number(Double(offsetMinutes))
        case .location(let placeId, let onArrival):
            fields["kind"] = .string("location")
            fields["placeId"] = .string(placeId)
            fields["trigger"] = .string(onArrival ? "arrive" : "leave")
        }
        try write(.alarm, id: id, fields: fields)
        return id
    }
}

/// Where a dragged task lands among the tasks it can be ordered against: those sharing its
/// category and priority. Tasks in other groups are passed over, because a task's order only
/// counts within its category and priority.
public struct TaskDrop: Equatable, Sendable {
    /// The nearest such task above the drop point.
    public var afterId: String?
    /// The nearest such task below it, used when none is above.
    public var beforeId: String?

    public init(afterId: String?, beforeId: String?) {
        self.afterId = afterId
        self.beforeId = beforeId
    }
}

extension Today {
    /// Where a task dropped at `offset` among `tasks`, as a list shows them, lands.
    public static func taskDrop(of id: String, droppedAt offset: Int, in tasks: [TaskItem])
        -> TaskDrop
    {
        guard let moved = tasks.first(where: { $0.id == id }) else {
            return TaskDrop(afterId: nil, beforeId: nil)
        }
        let isPeer: (TaskItem) -> Bool = {
            $0.id != id && $0.categoryId == moved.categoryId && $0.priority == moved.priority
        }
        let split = min(max(offset, 0), tasks.count)
        return TaskDrop(
            afterId: tasks[..<split].last(where: isPeer)?.id,
            beforeId: tasks[split...].first(where: isPeer)?.id)
    }
}

extension MemStore {
    /// Moves a task within its category and priority, next to the task a drop named.
    public func moveTask(id: String, to drop: TaskDrop) throws {
        guard let task = try task(id: id) else { return }
        // A task added on this device has no position until it syncs, so it can't anchor a key.
        let peers = try tasks()
            .filter {
                $0.id != id && $0.categoryId == task.categoryId && $0.priority == task.priority
                    && !$0.isCompleted && $0.position != nil
            }
            .sorted(by: Today.ordering(categoryRank: [:]))
        let slot: Int
        if let afterId = drop.afterId, let index = peers.firstIndex(where: { $0.id == afterId }) {
            slot = index + 1
        } else if let beforeId = drop.beforeId,
            let index = peers.firstIndex(where: { $0.id == beforeId })
        {
            slot = index
        } else {
            return
        }
        let before = slot > 0 ? peers[slot - 1].position : nil
        let after = slot < peers.count ? peers[slot].position : nil
        try write(
            .task, id: id, fields: ["position": .string(try FractionalIndex.between(before, after))]
        )
    }
}
