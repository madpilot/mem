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
