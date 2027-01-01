import Foundation

/// How many of a task's sub-tasks are done.
public struct SubTaskProgress: Equatable, Sendable {
    public var done: Int
    public var total: Int

    public init(done: Int, total: Int) {
        self.done = done
        self.total = total
    }

    public var open: Int { total - done }
}

/// A task in a category's list: a top-level task, or a sub-task shown beneath its parent.
public struct NestedTask: Identifiable, Equatable, Sendable {
    public var task: TaskItem
    /// Shown indented beneath its parent.
    public var isNested: Bool
    /// `nil` for a task without sub-tasks.
    public var progress: SubTaskProgress?

    public var id: String { task.id }
}

extension Today {
    /// A task's sub-tasks in the order the server keeps siblings: by position alone, whatever
    /// their priority.
    public static func subTasks(of parentId: String, in tasks: [TaskItem]) -> [TaskItem] {
        tasks
            .filter { $0.parentTaskId == parentId }
            .sorted { a, b in
                a.position == b.position
                    ? precedes(a.id, b.id) : precedes(a.position ?? "~", b.position ?? "~")
            }
    }

    public static func progress(of parentId: String, in tasks: [TaskItem]) -> SubTaskProgress? {
        let children = tasks.filter { $0.parentTaskId == parentId }
        guard !children.isEmpty else { return nil }
        return SubTaskProgress(
            done: children.filter(\.isCompleted).count, total: children.count)
    }

    /// `shown` in list order, with each task's open sub-tasks beneath it, whether or not they're
    /// in `shown` themselves: a list picks tasks by their own fields, such as a date, and a parent
    /// should look the same in every list. A sub-task stands on its own only when its parent
    /// isn't among `parents`, the tasks shown elsewhere on the same screen, so it's never shown
    /// twice there.
    public static func nested(
        _ shown: [TaskItem], all tasks: [TaskItem], parents: Set<String>? = nil
    ) -> [NestedTask] {
        let onScreen = parents ?? Set(shown.map(\.id))
        let openChildren = Dictionary(grouping: tasks.filter { $0.isSubTask && !$0.isCompleted }) {
            $0.parentTaskId ?? ""
        }
        var rows: [NestedTask] = []
        for task in shown {
            if let parentId = task.parentTaskId, onScreen.contains(parentId) {
                continue
            }
            rows.append(
                NestedTask(task: task, isNested: false, progress: progress(of: task.id, in: tasks)))
            let children = subTasks(of: task.id, in: openChildren[task.id] ?? [])
            rows += children.map { NestedTask(task: $0, isNested: true, progress: nil) }
        }
        return rows
    }
}

extension MemStore {
    /// The open tasks filed in a category, with sub-tasks nested beneath their parents.
    public func nestedOpenTasks(inCategory categoryId: String) throws -> [NestedTask] {
        Today.nested(try openTasks(inCategory: categoryId), all: try tasks())
    }

    /// Every sub-task of a task, done or not, in sibling order.
    public func subTasks(of parentId: String) throws -> [TaskItem] {
        Today.subTasks(of: parentId, in: try tasks())
    }

    public func subTaskProgress(of parentId: String) throws -> SubTaskProgress? {
        Today.progress(of: parentId, in: try tasks())
    }

    /// Adds a sub-task beneath `parentId`, in the parent's category whatever the draft names.
    /// The server places it after its siblings. Returns its ID, or `nil` without the parent.
    @discardableResult
    public func addSubTask(
        _ draft: TaskDraft, to parentId: String, notes: String? = nil,
        id: String = UUID().uuidString.lowercased()
    ) throws -> String? {
        guard let parent = try task(id: parentId) else { return nil }
        var fields: [String: JSONValue] = [
            "title": .string(draft.title),
            "parentTaskId": .string(parentId),
            "priority": .number(Double(draft.priority)),
            "doDate": try draft.doDate.map(JSONValue.init(encoding:)) ?? .null,
            "deadline": try draft.deadline.map(JSONValue.init(encoding:)) ?? .null,
        ]
        if let categoryId = parent.categoryId {
            fields["categoryId"] = .string(categoryId)
        }
        if let notes, !notes.isEmpty {
            fields["notes"] = .string(notes)
        }
        try write(.task, id: id, fields: fields)
        return id
    }

    /// Completes a task, and its open sub-tasks too when `includingSubTasks` is set. Otherwise
    /// they stay open on their own.
    public func complete(taskId: String, includingSubTasks: Bool, at date: Date = Date()) throws {
        try complete(taskId: taskId, at: date)
        guard includingSubTasks else { return }
        for child in try subTasks(of: taskId) where !child.isCompleted {
            try complete(taskId: child.id, at: date)
        }
    }

    /// Deletes a task with its sub-tasks, as the server does when it syncs, so they don't linger
    /// here until then.
    public func deleteTask(id: String, at date: Date = Date()) throws {
        for child in try subTasks(of: id) {
            try delete(.task, id: child.id, at: date)
        }
        try delete(.task, id: id, at: date)
    }
}
