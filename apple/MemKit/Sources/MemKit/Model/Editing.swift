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
        if case .category(let categoryId) = edit {
            try move(taskId: taskId, toCategory: categoryId)
            return
        }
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
        case .category:
            return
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

    /// A sub-task moved to another category leaves its parent, which the server would otherwise
    /// move it back beside. A parent takes its sub-tasks with it, as the server does when it syncs.
    private func move(taskId: String, toCategory categoryId: String) throws {
        guard let task = try task(id: taskId) else { return }
        var fields: [String: JSONValue] = ["categoryId": .string(categoryId)]
        if task.isSubTask, task.categoryId != categoryId {
            fields["parentTaskId"] = .null
        }
        try write(.task, id: taskId, fields: fields)
        for child in try subTasks(of: taskId) where child.categoryId != categoryId {
            try write(.task, id: child.id, fields: ["categoryId": .string(categoryId)])
        }
    }

    /// Copies a task with its fields, alarms and sub-tasks. Returns the copy's ID. The server
    /// places the copy at the end of its priority, and a completed task's copy starts open. A
    /// sub-task's copy stays beneath the same parent.
    @discardableResult
    public func duplicateTask(
        id: String, as newId: String = UUID().uuidString.lowercased(), under parentId: String? = nil
    ) throws -> String? {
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
        if let parent = parentId ?? task.parentTaskId {
            fields["parentTaskId"] = .string(parent)
        }
        try write(.task, id: newId, fields: fields)
        for alarm in try alarms(forTask: id) {
            try addAlarm(taskId: newId, trigger: alarm.trigger, isPriority: alarm.isPriority)
        }
        if parentId == nil {
            for child in try subTasks(of: id) {
                try duplicateTask(id: child.id, under: newId)
            }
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

/// Where a dragged task lands, next to a task it can be ordered against: a sibling sub-task of
/// the same parent, or for a top-level task one sharing its category and priority. A task's order
/// only counts within that group.
public struct TaskDrop: Equatable, Sendable {
    /// The task straight above the gap, when it's in the group.
    public var afterId: String?
    /// The task straight below the gap, when it's in the group.
    public var beforeId: String?

    public init(afterId: String?, beforeId: String?) {
        self.afterId = afterId
        self.beforeId = beforeId
    }
}

extension Today {
    /// Where `moved` lands in a gap of `tasks`, a list as shown without the moved task. Gap 0 is
    /// above the first task. `nil` when neither neighbour is in its group, so the drop is refused
    /// rather than moving the task somewhere other than where it was dropped.
    public static func taskDrop(of moved: TaskItem, atGap gap: Int, in tasks: [TaskItem])
        -> TaskDrop?
    {
        let isPeer: (TaskItem) -> Bool = { isSibling($0, of: moved) }
        let above = gap > 0 && gap <= tasks.count ? tasks[gap - 1] : nil
        let below = gap >= 0 && gap < tasks.count ? tasks[gap] : nil
        let drop = TaskDrop(
            afterId: above.flatMap { isPeer($0) ? $0.id : nil },
            beforeId: below.flatMap { isPeer($0) ? $0.id : nil })
        return drop.afterId == nil && drop.beforeId == nil ? nil : drop
    }

    /// Sub-tasks are ordered among their parent's other sub-tasks, whatever their priority.
    static func isSibling(_ task: TaskItem, of other: TaskItem) -> Bool {
        guard task.parentTaskId == other.parentTaskId else { return false }
        return task.isSubTask
            || (task.categoryId == other.categoryId && task.priority == other.priority)
    }
}

extension MemStore {
    /// Moves a task within its category and priority, next to the task a drop named.
    public func moveTask(id: String, to drop: TaskDrop) throws {
        guard let task = try task(id: id) else { return }
        // A task added on this device has no position until it syncs, so it can't anchor a key.
        let candidates = try tasks().filter {
            $0.id != id && Today.isSibling($0, of: task) && !$0.isCompleted && $0.position != nil
        }
        let peers =
            task.parentTaskId.map { Today.subTasks(of: $0, in: candidates) }
            ?? candidates.sorted(by: Today.ordering(categoryRank: [:]))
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
